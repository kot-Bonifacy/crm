/**
 * Moduł kart lojalnościowych (Faza 15).
 *
 * System tierowy (2 progi, wymieniają się):
 *   - visits < TIER_1_VISITS                       → 0% (brak tieru)
 *   - TIER_1_VISITS <= visits < TIER_2_VISITS       → TIER_1_PERCENT (stały klient)
 *   - visits >= TIER_2_VISITS                       → TIER_2_PERCENT (VIP)
 *
 * Admin może podnieść klienta wcześniej przez `manualDiscountPercent`
 * (override floor): `effectivePercent = max(automaticPercent, manualPercent)`.
 * Override nie modyfikuje `automaticTier` — UI nadal pokazuje rzeczywisty
 * stan zasłużenia, a manualna podłoga jest osobnym sygnałem.
 *
 * Inkrement `visitsCount` i `totalSpent` zachodzi w transakcji przy
 * oznaczeniu wizyty jako COMPLETED — helper `recordCompletedVisit` w tym
 * pliku, wołany z `appointments/service.ts#complete`.
 *
 * Snapshot zniżki w momencie tworzenia wizyty: `applyLoyaltyToServices`
 * przelicza ceny pozycji (originalPrice ← service.price, price ← original *
 * (1 - effectivePercent/100), zaokrąglone half-up do 2 miejsc) i zwraca
 * tier + effectivePercent do zapisania na Appointment. Helper jest wołany
 * z `appointments/service.ts#create/update` i `public/service.ts#createBooking`.
 *
 * RBAC:
 *   - GET /api/loyalty/cards/:clientId — ADMIN i RECEPTION.
 *   - PATCH /api/loyalty/cards/:clientId/manual-discount — wyłącznie ADMIN.
 *   - EMPLOYEE nie ma dostępu do modułu (nie operuje on przychodami klienta).
 */

import { Prisma } from '@prisma/client';
import type { LoyaltyCard } from '@prisma/client';
import {
  computeLoyaltyDiscount,
  type LoyaltyCardDetail,
  type LoyaltyManualDiscountUpdate,
  type LoyaltyTier,
  type LoyaltyTierConfig,
  type Role,
} from '@crm/shared';
import { env } from '../../config/env.js';
import { prisma } from '../../infra/prisma.js';
import { audit } from '../../utils/audit.js';
import { ForbiddenError, NotFoundError } from '../../utils/errors.js';

type ActorCtx = {
  actorId: number;
  actorRole: Role;
  ip: string | null;
};

// ---------------------------------------------------------------------
// Konfiguracja tieru (z env)
// ---------------------------------------------------------------------

export function getTierConfig(): LoyaltyTierConfig {
  return {
    tier1: { visits: env.LOYALTY_TIER_1_VISITS, percent: env.LOYALTY_TIER_1_PERCENT },
    tier2: { visits: env.LOYALTY_TIER_2_VISITS, percent: env.LOYALTY_TIER_2_PERCENT },
  };
}

// ---------------------------------------------------------------------
// Karta — find-or-create + DTO
// ---------------------------------------------------------------------

/**
 * Pobiera kartę klienta. Jeśli nie istnieje — tworzy pustą (visitsCount=0,
 * totalSpent=0, manualDiscountPercent=0). Karta zawsze istnieje 1:1 do
 * klienta po pierwszym dostępie.
 *
 * Używany przez:
 *   - GET endpoint (admin/recepcja patrzy na kartę),
 *   - `applyLoyaltyToServices` (snapshot zniżki przy create wizyty),
 *   - `recordCompletedVisit` (increment przy COMPLETED).
 */
export async function getOrCreateCard(
  clientId: number,
  tx?: Prisma.TransactionClient,
): Promise<LoyaltyCard> {
  const db = tx ?? prisma;
  const existing = await db.loyaltyCard.findUnique({ where: { clientId } });
  if (existing) return existing;
  return db.loyaltyCard.create({ data: { clientId } });
}

function buildNextTierInfo(
  card: LoyaltyCard,
  config: LoyaltyTierConfig,
): LoyaltyCardDetail['nextTier'] {
  const v = card.visitsCount;
  if (v < config.tier1.visits) {
    return {
      tier: 1,
      visitsRemaining: config.tier1.visits - v,
      percent: config.tier1.percent,
    };
  }
  if (v < config.tier2.visits) {
    return {
      tier: 2,
      visitsRemaining: config.tier2.visits - v,
      percent: config.tier2.percent,
    };
  }
  return null;
}

function toDetail(card: LoyaltyCard, config: LoyaltyTierConfig): LoyaltyCardDetail {
  const calc = computeLoyaltyDiscount(card.visitsCount, card.manualDiscountPercent, config);
  return {
    clientId: card.clientId,
    visitsCount: card.visitsCount,
    totalSpent: card.totalSpent.toFixed(2),
    manualDiscountPercent: card.manualDiscountPercent,
    automaticTier: calc.automaticTier,
    automaticPercent: calc.automaticPercent,
    effectivePercent: calc.effectivePercent,
    config,
    nextTier: buildNextTierInfo(card, config),
    updatedAt: card.updatedAt.toISOString(),
  };
}

export async function getCard(clientId: number): Promise<LoyaltyCardDetail> {
  const client = await prisma.client.findUnique({
    where: { id: clientId },
    select: { id: true },
  });
  if (!client) throw new NotFoundError('Klient nie istnieje.');
  const card = await getOrCreateCard(clientId);
  return toDetail(card, getTierConfig());
}

// ---------------------------------------------------------------------
// PATCH manual discount (admin-only)
// ---------------------------------------------------------------------

export async function setManualDiscount(
  clientId: number,
  input: LoyaltyManualDiscountUpdate,
  ctx: ActorCtx,
): Promise<LoyaltyCardDetail> {
  if (ctx.actorRole !== 'ADMIN') {
    throw new ForbiddenError('Tylko ADMIN może nadawać bonus lojalnościowy.');
  }
  const client = await prisma.client.findUnique({
    where: { id: clientId },
    select: { id: true, anonymizedAt: true },
  });
  if (!client) throw new NotFoundError('Klient nie istnieje.');

  const card = await getOrCreateCard(clientId);
  const previous = card.manualDiscountPercent;

  const updated = await prisma.loyaltyCard.update({
    where: { id: card.id },
    data: { manualDiscountPercent: input.manualDiscountPercent },
  });

  await audit({
    userId: ctx.actorId,
    action: 'loyalty.manual_discount.update',
    entity: 'LoyaltyCard',
    entityId: String(updated.id),
    metadata: {
      clientId,
      previous,
      next: input.manualDiscountPercent,
    },
    ip: ctx.ip,
  });

  return toDetail(updated, getTierConfig());
}

// ---------------------------------------------------------------------
// Snapshot zniżki w momencie tworzenia wizyty
// ---------------------------------------------------------------------

/**
 * Wejście: lista pozycji z bazową ceną (= price z Service lub override
 * z EmployeeService). Zwraca tę samą listę z polami `originalPrice` i
 * obniżoną `price` (lub `originalPrice=null` jeśli effective discount = 0).
 *
 * Zaokrąglanie: per pozycja half-up do 2 miejsc (Prisma.Decimal). Suma
 * `totalPrice` wizyty = suma zaokrąglonych pozycji (jak w F14 prowizji).
 * To może dawać o 0.01 inny wynik niż "zaokrąglona suma surowa", ale
 * jest spójne — księgowa może zsumować pozycje i dostanie ten sam wynik
 * co w nagłówku wizyty.
 *
 * Funkcja jest pure (nie czyta bazy) — config i `effectivePercent` są
 * wstrzykiwane. Wywołujący najpierw pobiera kartę (np. w transakcji),
 * liczy `effectivePercent` przez `computeLoyaltyDiscount` i woła ten helper.
 */
const DECIMAL_ROUND_HALF_UP = 4 as const;

export type PricedService = {
  serviceId: number;
  name: string;
  durationMinutes: number;
  price: Prisma.Decimal;
  originalPrice: Prisma.Decimal | null;
  order: number;
};

export function applyDiscountToServices(
  resolved: Array<{
    serviceId: number;
    name: string;
    durationMinutes: number;
    price: Prisma.Decimal;
    order: number;
  }>,
  effectivePercent: number,
): PricedService[] {
  if (effectivePercent <= 0) {
    return resolved.map((r) => ({
      serviceId: r.serviceId,
      name: r.name,
      durationMinutes: r.durationMinutes,
      price: r.price,
      originalPrice: null,
      order: r.order,
    }));
  }
  const multiplier = new Prisma.Decimal(100 - effectivePercent).div(100);
  return resolved.map((r) => {
    const original = r.price;
    const discounted = r.price.mul(multiplier).toDecimalPlaces(2, DECIMAL_ROUND_HALF_UP);
    return {
      serviceId: r.serviceId,
      name: r.name,
      durationMinutes: r.durationMinutes,
      price: discounted,
      originalPrice: original,
      order: r.order,
    };
  });
}

/**
 * Pomocnik dla create wizyty: zwraca jednocześnie ceny po zniżce i metadane
 * do zapisu na Appointment (`discountPercent`, `loyaltyTier`).
 *
 * Wołany w transakcji `prisma.$transaction` (przyjmuje opcjonalny `tx`),
 * żeby create karty (jeśli klient jeszcze jej nie ma) i create wizyty
 * były atomowe.
 */
export async function snapshotLoyaltyForCreate(
  clientId: number,
  resolved: Array<{
    serviceId: number;
    name: string;
    durationMinutes: number;
    price: Prisma.Decimal;
    order: number;
  }>,
  tx?: Prisma.TransactionClient,
): Promise<{
  priced: PricedService[];
  discountPercent: number;
  loyaltyTier: LoyaltyTier;
}> {
  const card = await getOrCreateCard(clientId, tx);
  const calc = computeLoyaltyDiscount(
    card.visitsCount,
    card.manualDiscountPercent,
    getTierConfig(),
  );
  const priced = applyDiscountToServices(resolved, calc.effectivePercent);
  return {
    priced,
    discountPercent: calc.effectivePercent,
    loyaltyTier: calc.automaticTier,
  };
}

// ---------------------------------------------------------------------
// Increment przy COMPLETED
// ---------------------------------------------------------------------

/**
 * Wołany przez `appointments/service.ts#complete` wewnątrz tej samej
 * transakcji co update statusu — gwarantuje, że jeśli update się powiedzie,
 * karta zostaje policzona, i odwrotnie.
 *
 * Idempotencja na poziomie statusu: complete() już sprawdza, że poprzedni
 * status to BOOKED/CONFIRMED (rzuca 409 dla COMPLETED), więc podwójne
 * wywołanie nie zwiększy licznika dwa razy.
 */
export async function recordCompletedVisit(
  tx: Prisma.TransactionClient,
  appointment: { clientId: number; totalPrice: Prisma.Decimal },
): Promise<void> {
  const card = await getOrCreateCard(appointment.clientId, tx);
  await tx.loyaltyCard.update({
    where: { id: card.id },
    data: {
      visitsCount: { increment: 1 },
      totalSpent: { increment: appointment.totalPrice },
    },
  });
}

/**
 * Faza 19 — rollback inkrementu przy cofnięciu COMPLETED. Wołany w tej
 * samej transakcji co update statusu COMPLETED → CONFIRMED, żeby zachować
 * spójność z `recordCompletedVisit`.
 *
 * Clamp do zera: jeśli karta byłaby ujemna (np. ktoś manualnie zmienił
 * licznik w bazie albo wizyta została stworzona przed wdrożeniem F15
 * i `totalSpent` był ustawiany poza całym tym mechanizmem), zatrzymujemy
 * się na 0 zamiast wpadać w wartości ujemne — księgowo bezsensowne, ale
 * też nie wywracamy aplikacji.
 */
export async function rollbackCompletedVisit(
  tx: Prisma.TransactionClient,
  appointment: { clientId: number; totalPrice: Prisma.Decimal },
): Promise<void> {
  const card = await getOrCreateCard(appointment.clientId, tx);
  const nextVisits = Math.max(0, card.visitsCount - 1);
  const nextTotalRaw = card.totalSpent.sub(appointment.totalPrice);
  const nextTotal = nextTotalRaw.lessThan(0) ? new Prisma.Decimal(0) : nextTotalRaw;
  await tx.loyaltyCard.update({
    where: { id: card.id },
    data: {
      visitsCount: nextVisits,
      totalSpent: nextTotal,
    },
  });
}
