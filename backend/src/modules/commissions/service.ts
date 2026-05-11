/**
 * Moduł prowizji (Faza 14) — krytyczna ścieżka pieniężna.
 *
 * Decyzje Fazy 14 (CLAUDE.md + ustalenia 2026-05-11):
 *   - Reguła `CommissionRule` per (userId, serviceId|null) z oknem
 *     [validFrom, validTo|∞], gdzie `serviceId=null` to stawka bazowa.
 *   - Overlap dwóch reguł dla tej samej pary (userId, serviceId) zabroniony
 *     — POST/PATCH zwraca 409. Admin musi najpierw zamknąć starą (validTo)
 *     albo ją usunąć.
 *   - Prowizja liczona PER POZYCJA wizyty (AppointmentService) — dla każdej
 *     pozycji szukamy reguły dopasowanej do (userId, serviceId, startAt);
 *     fallback do bazowej (userId, null, startAt). Brak reguły → prowizja
 *     0.00 + warning (decyzja użytkownika, żeby admin widział luki).
 *   - Liczone WYŁĄCZNIE wizyty `status=COMPLETED` (spójnie z F13).
 *   - Data przypisania wizyty do miesiąca i wyboru reguły: `Appointment.startAt`
 *     (spójnie z F13). Strefa: lokalna procesu (Europe/Warsaw).
 *   - Zaokrąglanie: per pozycja do 2 miejsc po przecinku, half-up. Suma
 *     miesięczna = suma zaokrąglonych linii (świadomie: jeśli komuś
 *     zsumuje się 0.01 wyżej niż "matematycznie", łatwiej to wyjaśnić
 *     pracownikowi pokazując linie).
 *   - Walidacja zakresu `percent` (0..100, max 2 miejsca) w shared/zod.
 *   - `inProgress` jeśli miesiąc jeszcze nie zamknięty (now < to). UI
 *     pokazuje banner "kwoty mogą się jeszcze zmienić".
 *
 * Reprezentacja okna w bazie:
 *   - `validFrom` zapisujemy jako 00:00:00.000 lokalnego dnia X.
 *   - `validTo` zapisujemy jako 23:59:59.999 lokalnego dnia Y (włącznie).
 *   - Algorytm: rule applies if `validFrom <= startAt && (validTo == null
 *     || validTo >= startAt)`.
 *   - Przy zwracaniu konwertujemy z powrotem przez `dateOnlyLocal()`.
 */

import { Prisma } from '@prisma/client';
import type { CommissionRule, User, Service } from '@prisma/client';
import {
  type CommissionAppointmentEntry,
  type CommissionCalculateQuery,
  type CommissionCalculationResponse,
  type CommissionLine,
  type CommissionRuleCreateRequest,
  type CommissionRuleItem,
  type CommissionRuleListQuery,
  type CommissionRuleUpdateRequest,
  type CommissionWarning,
  type Role,
} from '@crm/shared';
import { prisma } from '../../infra/prisma.js';
import { audit } from '../../utils/audit.js';
import { combineDateAndTime, dateOnlyLocal } from '../../utils/time.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../utils/errors.js';

type ActorCtx = {
  actorId: number;
  actorRole: Role;
  ip: string | null;
};

// ---------------------------------------------------------------------
// Helpers — daty / decimal / zaokrąglanie
// ---------------------------------------------------------------------

/** Zapis daty początkowej obowiązywania reguły: 00:00:00.000 lokalnie. */
function dayStartLocal(iso: string): Date {
  return combineDateAndTime(iso, '00:00');
}

/** Zapis daty końcowej obowiązywania (włącznie): 23:59:59.999 lokalnie. */
function dayEndLocalInclusive(iso: string): Date {
  const d = combineDateAndTime(iso, '23:59');
  d.setSeconds(59, 999);
  return d;
}

/**
 * Zaokrąglenie half-up do 2 miejsc. Prisma używa decimal.js, gdzie tryby:
 *   4 = ROUND_HALF_UP (5 zaokrągla w górę — standard PL księgowy).
 * Używamy stałej numerycznej, bo typowanie `Prisma.Decimal.ROUND_HALF_UP`
 * w zależności od wersji bywa kapryśne.
 */
const DECIMAL_ROUND_HALF_UP = 4 as const;

function roundHalfUp2(d: Prisma.Decimal): Prisma.Decimal {
  return d.toDecimalPlaces(2, DECIMAL_ROUND_HALF_UP);
}

function decimalToFixed2(d: Prisma.Decimal): string {
  return d.toFixed(2);
}

/** Granice miesiąca "YYYY-MM" w strefie lokalnej procesu, jako [from, to). */
function monthBoundaries(month: string): { from: Date; to: Date; year: number; monthIdx: number } {
  const [yStr, mStr] = month.split('-');
  const year = Number(yStr);
  const m = Number(mStr);
  if (
    Number.isNaN(year) ||
    Number.isNaN(m) ||
    m < 1 ||
    m > 12 ||
    yStr.length !== 4 ||
    mStr.length !== 2
  ) {
    throw new BadRequestError('Nieprawidłowy miesiąc (oczekiwane YYYY-MM).');
  }
  const from = new Date(year, m - 1, 1, 0, 0, 0, 0);
  const to = new Date(year, m, 1, 0, 0, 0, 0);
  return { from, to, year, monthIdx: m - 1 };
}

// ---------------------------------------------------------------------
// CRUD reguł
// ---------------------------------------------------------------------

type RuleRow = CommissionRule & {
  user: Pick<User, 'id' | 'firstName' | 'lastName'>;
  service: Pick<Service, 'id' | 'name' | 'category'> | null;
};

function toRuleItem(r: RuleRow): CommissionRuleItem {
  return {
    id: r.id,
    userId: r.userId,
    user: { id: r.user.id, firstName: r.user.firstName, lastName: r.user.lastName },
    serviceId: r.serviceId,
    service: r.service
      ? { id: r.service.id, name: r.service.name, category: r.service.category }
      : null,
    percent: decimalToFixed2(r.percent),
    validFrom: dateOnlyLocal(r.validFrom),
    validTo: r.validTo ? dateOnlyLocal(r.validTo) : null,
  };
}

/**
 * Sprawdza, czy nowa reguła nie nakłada się czasowo z inną dla tej samej pary
 * (userId, serviceId). `serviceId=null` porównujemy do innych null (stawka
 * bazowa) — per-usługa nie konfliktuje z bazową, bo to inny zakres.
 *
 * Overlap intervali [aFrom, aTo|∞] vs [bFrom, bTo|∞]:
 *   `aFrom <= bTo  AND  bFrom <= aTo` (gdzie null = +∞).
 */
async function ensureNoOverlap(
  userId: number,
  serviceId: number | null,
  validFrom: Date,
  validTo: Date | null,
  excludeRuleId?: number,
): Promise<void> {
  const candidates = await prisma.commissionRule.findMany({
    where: {
      userId,
      // Prisma: ustawienie `null` w where generuje `IS NULL`.
      serviceId: serviceId === null ? null : serviceId,
      ...(excludeRuleId !== undefined ? { id: { not: excludeRuleId } } : {}),
    },
  });
  for (const r of candidates) {
    const aFrom = r.validFrom.getTime();
    const aTo = r.validTo ? r.validTo.getTime() : Number.POSITIVE_INFINITY;
    const bFrom = validFrom.getTime();
    const bTo = validTo ? validTo.getTime() : Number.POSITIVE_INFINITY;
    if (aFrom <= bTo && bFrom <= aTo) {
      throw new ConflictError(
        'Reguła nakłada się czasowo z istniejącą dla tej samej pary pracownik/usługa.',
        {
          conflictingRuleId: r.id,
          validFrom: dateOnlyLocal(r.validFrom),
          validTo: r.validTo ? dateOnlyLocal(r.validTo) : null,
        },
      );
    }
  }
}

async function ensureUserExists(userId: number): Promise<{ id: number; bookable: boolean }> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, bookable: true },
  });
  if (!u) throw new NotFoundError('Pracownik nie istnieje.');
  return u;
}

async function ensureServiceExists(serviceId: number): Promise<void> {
  const s = await prisma.service.findUnique({ where: { id: serviceId }, select: { id: true } });
  if (!s) throw new NotFoundError('Usługa nie istnieje.');
}

export async function listRules(query: CommissionRuleListQuery): Promise<CommissionRuleItem[]> {
  const where: Prisma.CommissionRuleWhereInput = {};
  if (query.userId !== undefined) where.userId = query.userId;
  if (query.serviceId !== undefined) where.serviceId = query.serviceId;
  if (query.active === 'true') {
    const now = new Date();
    where.validFrom = { lte: now };
    where.OR = [{ validTo: null }, { validTo: { gte: now } }];
  } else if (query.active === 'false') {
    const now = new Date();
    where.OR = [{ validFrom: { gt: now } }, { validTo: { not: null, lt: now } }];
  }
  const rows = await prisma.commissionRule.findMany({
    where,
    include: {
      user: { select: { id: true, firstName: true, lastName: true } },
      service: { select: { id: true, name: true, category: true } },
    },
    orderBy: [{ userId: 'asc' }, { serviceId: 'asc' }, { validFrom: 'desc' }],
  });
  return rows.map(toRuleItem);
}

export async function createRule(
  input: CommissionRuleCreateRequest,
  ctx: ActorCtx,
): Promise<CommissionRuleItem> {
  await ensureUserExists(input.userId);
  if (input.serviceId) await ensureServiceExists(input.serviceId);

  const validFrom = dayStartLocal(input.validFrom);
  const validTo = input.validTo ? dayEndLocalInclusive(input.validTo) : null;
  if (validTo && validTo.getTime() < validFrom.getTime()) {
    throw new BadRequestError('Data końcowa musi być >= początkowej.');
  }

  const serviceId = input.serviceId ?? null;
  await ensureNoOverlap(input.userId, serviceId, validFrom, validTo);

  const created = await prisma.commissionRule.create({
    data: {
      userId: input.userId,
      serviceId,
      // Prisma akceptuje string z 2-dp dla Decimal.
      percent: input.percent,
      validFrom,
      validTo,
    },
    include: {
      user: { select: { id: true, firstName: true, lastName: true } },
      service: { select: { id: true, name: true, category: true } },
    },
  });

  await audit({
    userId: ctx.actorId,
    action: 'commission.rule.create',
    entity: 'CommissionRule',
    entityId: String(created.id),
    metadata: {
      userId: input.userId,
      serviceId,
      percent: input.percent,
      validFrom: input.validFrom,
      validTo: input.validTo ?? null,
    },
    ip: ctx.ip,
  });

  return toRuleItem(created);
}

export async function updateRule(
  ruleId: number,
  input: CommissionRuleUpdateRequest,
  ctx: ActorCtx,
): Promise<CommissionRuleItem> {
  const existing = await prisma.commissionRule.findUnique({ where: { id: ruleId } });
  if (!existing) throw new NotFoundError('Reguła nie istnieje.');

  const nextValidFrom =
    input.validFrom !== undefined ? dayStartLocal(input.validFrom) : existing.validFrom;
  let nextValidTo: Date | null;
  if (input.validTo === undefined) {
    nextValidTo = existing.validTo;
  } else if (input.validTo === null) {
    nextValidTo = null;
  } else {
    nextValidTo = dayEndLocalInclusive(input.validTo);
  }
  if (nextValidTo && nextValidTo.getTime() < nextValidFrom.getTime()) {
    throw new BadRequestError('Data końcowa musi być >= początkowej.');
  }

  // Sprawdź overlap z wykluczeniem siebie.
  await ensureNoOverlap(
    existing.userId,
    existing.serviceId,
    nextValidFrom,
    nextValidTo,
    existing.id,
  );

  const data: Prisma.CommissionRuleUpdateInput = {};
  if (input.percent !== undefined) data.percent = input.percent;
  if (input.validFrom !== undefined) data.validFrom = nextValidFrom;
  if (input.validTo !== undefined) data.validTo = nextValidTo;

  const updated = await prisma.commissionRule.update({
    where: { id: ruleId },
    data,
    include: {
      user: { select: { id: true, firstName: true, lastName: true } },
      service: { select: { id: true, name: true, category: true } },
    },
  });

  await audit({
    userId: ctx.actorId,
    action: 'commission.rule.update',
    entity: 'CommissionRule',
    entityId: String(updated.id),
    metadata: {
      changes: input,
    },
    ip: ctx.ip,
  });

  return toRuleItem(updated);
}

export async function deleteRule(ruleId: number, ctx: ActorCtx): Promise<void> {
  const existing = await prisma.commissionRule.findUnique({ where: { id: ruleId } });
  if (!existing) throw new NotFoundError('Reguła nie istnieje.');
  await prisma.commissionRule.delete({ where: { id: ruleId } });
  await audit({
    userId: ctx.actorId,
    action: 'commission.rule.delete',
    entity: 'CommissionRule',
    entityId: String(ruleId),
    metadata: {
      userId: existing.userId,
      serviceId: existing.serviceId,
      percent: existing.percent.toFixed(2),
    },
    ip: ctx.ip,
  });
}

// ---------------------------------------------------------------------
// Wyliczenie prowizji
// ---------------------------------------------------------------------

/**
 * Wybiera regułę obowiązującą dla (userId, serviceId) w danym momencie.
 * Priorytet: per-usługa, fallback: bazowa (serviceId=null). Po walidacji
 * nakładania (przy POST/PATCH) dla danej pary i momentu powinna istnieć
 * co najwyżej jedna reguła pasująca; jeśli z jakiegoś powodu są dwie
 * (np. ręczna manipulacja w bazie), bierzemy pierwszą po `validFrom desc`
 * — czyli najnowszą zaczynającą się obowiązywanie.
 */
function pickRule(
  rules: CommissionRule[],
  serviceId: number,
  startAt: Date,
): { rule: CommissionRule; scope: 'PER_SERVICE' | 'BASE' } | null {
  const t = startAt.getTime();
  const matchesMoment = (r: CommissionRule): boolean => {
    if (r.validFrom.getTime() > t) return false;
    if (r.validTo && r.validTo.getTime() < t) return false;
    return true;
  };
  const sortByValidFromDesc = (a: CommissionRule, b: CommissionRule) =>
    b.validFrom.getTime() - a.validFrom.getTime();

  const perService = rules
    .filter((r) => r.serviceId === serviceId)
    .filter(matchesMoment)
    .sort(sortByValidFromDesc);
  if (perService.length > 0) return { rule: perService[0]!, scope: 'PER_SERVICE' };

  const baseRules = rules
    .filter((r) => r.serviceId === null)
    .filter(matchesMoment)
    .sort(sortByValidFromDesc);
  if (baseRules.length > 0) return { rule: baseRules[0]!, scope: 'BASE' };

  return null;
}

type CalculationContext = {
  user: { id: number; firstName: string; lastName: string; color: string | null };
  month: string;
  from: Date;
  to: Date;
  inProgress: boolean;
  items: CommissionAppointmentEntry[];
  warnings: CommissionWarning[];
  totalRevenue: Prisma.Decimal;
  totalCommission: Prisma.Decimal;
};

async function buildCalculation(
  query: CommissionCalculateQuery,
  ctx: ActorCtx,
): Promise<CalculationContext> {
  if (ctx.actorRole !== 'ADMIN' && ctx.actorId !== query.userId) {
    throw new ForbiddenError('Nie masz dostępu do prowizji innego pracownika.');
  }

  const user = await prisma.user.findUnique({
    where: { id: query.userId },
    select: { id: true, firstName: true, lastName: true, color: true },
  });
  if (!user) throw new NotFoundError('Pracownik nie istnieje.');

  const { from, to } = monthBoundaries(query.month);

  const appointments = await prisma.appointment.findMany({
    where: {
      employeeId: query.userId,
      status: 'COMPLETED',
      startAt: { gte: from, lt: to },
    },
    select: {
      id: true,
      startAt: true,
      endAt: true,
      totalPrice: true,
      client: { select: { id: true, firstName: true, lastName: true, anonymizedAt: true } },
      services: {
        orderBy: { order: 'asc' },
        select: {
          id: true,
          serviceId: true,
          price: true,
          service: { select: { name: true } },
        },
      },
    },
    orderBy: { startAt: 'asc' },
  });

  const rules = await prisma.commissionRule.findMany({
    where: { userId: query.userId },
  });

  const items: CommissionAppointmentEntry[] = [];
  const warnings: CommissionWarning[] = [];
  let totalRevenue = new Prisma.Decimal(0);
  let totalCommission = new Prisma.Decimal(0);

  for (const apt of appointments) {
    const lines: CommissionLine[] = [];
    let aptCommission = new Prisma.Decimal(0);
    let aptRevenue = new Prisma.Decimal(0);

    for (const svcLine of apt.services) {
      aptRevenue = aptRevenue.add(svcLine.price);
      const picked = pickRule(rules, svcLine.serviceId, apt.startAt);
      if (!picked) {
        warnings.push({
          appointmentId: apt.id,
          appointmentServiceId: svcLine.id,
          serviceId: svcLine.serviceId,
          serviceName: svcLine.service.name,
          code: 'NO_RULE',
          message: `Brak reguły prowizyjnej dla usługi "${svcLine.service.name}" w dniu wizyty.`,
        });
        lines.push({
          appointmentServiceId: svcLine.id,
          serviceId: svcLine.serviceId,
          serviceName: svcLine.service.name,
          price: decimalToFixed2(svcLine.price),
          percent: null,
          commission: '0.00',
          ruleId: null,
          ruleScope: null,
        });
        continue;
      }
      const commissionRaw = svcLine.price.mul(picked.rule.percent).div(100);
      const commission = roundHalfUp2(commissionRaw);
      aptCommission = aptCommission.add(commission);
      lines.push({
        appointmentServiceId: svcLine.id,
        serviceId: svcLine.serviceId,
        serviceName: svcLine.service.name,
        price: decimalToFixed2(svcLine.price),
        percent: decimalToFixed2(picked.rule.percent),
        commission: decimalToFixed2(commission),
        ruleId: picked.rule.id,
        ruleScope: picked.scope,
      });
    }

    totalRevenue = totalRevenue.add(aptRevenue);
    totalCommission = totalCommission.add(aptCommission);

    items.push({
      appointmentId: apt.id,
      startAt: apt.startAt.toISOString(),
      endAt: apt.endAt.toISOString(),
      totalPrice: decimalToFixed2(aptRevenue),
      totalCommission: decimalToFixed2(aptCommission),
      client: {
        id: apt.client.id,
        firstName: apt.client.anonymizedAt ? '[anonimizowany]' : apt.client.firstName,
        lastName: apt.client.anonymizedAt ? null : apt.client.lastName,
      },
      lines,
    });
  }

  const now = new Date();
  const inProgress = now.getTime() < to.getTime();

  return {
    user,
    month: query.month,
    from,
    to,
    inProgress,
    items,
    warnings,
    totalRevenue,
    totalCommission,
  };
}

export async function calculate(
  query: CommissionCalculateQuery,
  ctx: ActorCtx,
): Promise<CommissionCalculationResponse> {
  const c = await buildCalculation(query, ctx);
  return {
    user: c.user,
    month: c.month,
    from: c.from.toISOString(),
    to: c.to.toISOString(),
    inProgress: c.inProgress,
    generatedAt: new Date().toISOString(),
    summary: {
      appointmentsCount: c.items.length,
      totalRevenue: decimalToFixed2(c.totalRevenue),
      totalCommission: decimalToFixed2(c.totalCommission),
    },
    items: c.items,
    warnings: c.warnings,
  };
}

// ---------------------------------------------------------------------
// Eksport CSV (per linia prowizyjna)
// ---------------------------------------------------------------------

const CSV_HEADERS = [
  'data',
  'godzina',
  'klient',
  'usługa',
  'cena',
  'procent',
  'prowizja',
  'zakres reguły',
] as const;

function csvEscape(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'number' ? String(v) : v;
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function localDateTime(d: Date): { date: string; time: string } {
  return {
    date: dateOnlyLocal(d),
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

function ruleScopeLabel(scope: 'PER_SERVICE' | 'BASE' | null): string {
  if (scope === 'PER_SERVICE') return 'per usługa';
  if (scope === 'BASE') return 'bazowa';
  return 'brak';
}

export async function exportCsv(
  query: CommissionCalculateQuery,
  ctx: ActorCtx,
): Promise<string> {
  const c = await buildCalculation(query, ctx);

  const lines: string[] = [];
  lines.push(CSV_HEADERS.map(csvEscape).join(','));

  for (const entry of c.items) {
    const dt = localDateTime(new Date(entry.startAt));
    const clientName = `${entry.client.firstName}${entry.client.lastName ? ` ${entry.client.lastName}` : ''}`;
    for (const line of entry.lines) {
      lines.push(
        [
          csvEscape(dt.date),
          csvEscape(dt.time),
          csvEscape(clientName),
          csvEscape(line.serviceName),
          csvEscape(line.price),
          csvEscape(line.percent ?? ''),
          csvEscape(line.commission),
          csvEscape(ruleScopeLabel(line.ruleScope)),
        ].join(','),
      );
    }
  }

  // BOM ﻿ + CRLF — spójnie z F13 (Excel rozpoznaje polskie znaki).
  return '﻿' + lines.join('\r\n') + '\r\n';
}
