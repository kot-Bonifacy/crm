/**
 * Publiczny portal rezerwacyjny (Faza 9). Bez auth — kontrolowany przez
 * rate-limit i walidację zgód RODO/SMS. Reużywa algorytm `computeWorkWindows`
 * z modułu appointments (sekcja 7 CLAUDE.md).
 */

import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import {
  AppointmentStatusSchema,
  type PublicAvailabilityQuery,
  type PublicAvailabilityResponse,
  type PublicAvailabilitySlot,
  type PublicBookingClient,
  type PublicBookingCreatedResponse,
  type PublicBookingCreateRequest,
  type PublicBookingDetail,
  type PublicBookingRescheduleRequest,
  type PublicEmployeeItem,
  type PublicEmployeesQuery,
  type PublicServiceItem,
} from '@crm/shared';
import { logger } from '../../infra/logger.js';
import { prisma } from '../../infra/prisma.js';
import { snapshotLoyaltyForCreate } from '../loyalty/service.js';
import {
  enqueueAppointmentCancelled,
  enqueueAppointmentRescheduled,
  enqueueBookingCreated,
} from '../notifications/service.js';
import { audit } from '../../utils/audit.js';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from '../../utils/errors.js';
import { normalizePhoneE164 } from '../../utils/phone.js';
import { buildClientSearchKey } from '../../utils/searchKey.js';
import {
  addMinutes,
  combineDateAndTime,
  dateOnlyLocal,
  nextDayISO,
} from '../../utils/time.js';
import { computeWorkWindows, findOverlapping } from '../appointments/service.js';

type Ctx = { ip: string | null };

// ---------------------------------------------------------------------
// Konfiguracja algorytmu (env z fallbackami — sekcja 16 CLAUDE.md)
// ---------------------------------------------------------------------

const SLOT_GRANULARITY_MINUTES = clampInt(
  process.env.SLOT_GRANULARITY_MINUTES,
  15,
  5,
  120,
);
const MIN_LEAD_TIME_MINUTES = clampInt(
  process.env.MIN_LEAD_TIME_MINUTES,
  60,
  0,
  24 * 60,
);
const MAX_BOOKING_HORIZON_DAYS = clampInt(
  process.env.MAX_BOOKING_HORIZON_DAYS,
  60,
  1,
  365,
);
/** Token anulowania ważny 30 dni od daty wizyty (CLAUDE.md sekcja 12 F9). */
const CANCEL_TOKEN_VALID_DAYS = 30;

function clampInt(raw: string | undefined, dflt: number, min: number, max: number): number {
  const n = raw === undefined ? NaN : Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}

// ---------------------------------------------------------------------
// /public/services
// ---------------------------------------------------------------------

export async function listServices(): Promise<PublicServiceItem[]> {
  const rows = await prisma.service.findMany({
    where: { active: true },
    orderBy: [{ category: 'asc' }, { name: 'asc' }],
  });
  return rows.map((s) => ({
    id: s.id,
    name: s.name,
    description: s.description,
    durationMinutes: s.durationMinutes,
    price: s.price.toFixed(2),
    category: s.category,
  }));
}

// ---------------------------------------------------------------------
// /public/employees
// ---------------------------------------------------------------------

function parseServiceIdsCsv(csv: string | undefined): number[] {
  if (!csv) return [];
  return csv.split(',').map((x) => Number.parseInt(x, 10)).filter((n) => Number.isInteger(n) && n > 0);
}

export async function listEmployees(query: PublicEmployeesQuery): Promise<PublicEmployeeItem[]> {
  const serviceIds = parseServiceIdsCsv(query.serviceIds);

  const rows = await prisma.user.findMany({
    where: {
      active: true,
      bookable: true,
      // Każda z wymaganych usług musi być w specjalizacjach pracownika.
      ...(serviceIds.length > 0
        ? { AND: serviceIds.map((sid) => ({ services: { some: { serviceId: sid } } })) }
        : {}),
    },
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      firstName: true,
      lastName: true,
      bio: true,
      color: true,
    },
  });

  return rows;
}

// ---------------------------------------------------------------------
// /public/availability
// ---------------------------------------------------------------------

type SlotCandidate = {
  startAt: Date;
  endAt: Date;
  employee: { id: number; firstName: string; lastName: string };
};

/**
 * Zwraca dostępne sloty dla `date` (lokalny dzień). Algorytm sekcja 7.
 *
 * Dla `employeeId=null`: bierzemy wszystkich aktywnych bookable, którzy mają
 * wszystkie wybrane usługi w specjalizacjach. Sloty z różnych pracowników
 * są scalane i deduplikowane po `startAt` (deterministycznie: pierwszy
 * pracownik wg ID wygrywa). UI portalu pokazuje godziny, niezależnie od kogo.
 */
export async function getAvailability(
  query: PublicAvailabilityQuery,
): Promise<PublicAvailabilityResponse> {
  const serviceIds = parseServiceIdsCsv(query.serviceIds);
  if (serviceIds.length === 0) {
    throw new BadRequestError('Wybierz co najmniej jedną usługę.');
  }

  // Walidacja zakresu daty.
  const today = dateOnlyLocal(new Date());
  if (query.date < today) {
    throw new BadRequestError('Nie można rezerwować w przeszłości.');
  }
  const horizonDays = daysBetween(today, query.date);
  if (horizonDays > MAX_BOOKING_HORIZON_DAYS) {
    throw new BadRequestError(
      `Maksymalny horyzont rezerwacji to ${MAX_BOOKING_HORIZON_DAYS} dni.`,
    );
  }

  // Pobierz usługi (aktywne) i policz wymagany czas (z bazowych durations).
  // Override per-employee jest stosowany dopiero przy POST — przy availability
  // zakładamy bazowy czas usługi (pesymistycznie), żeby nie obiecywać slotu,
  // który po wyborze pracownika zniknie. To trochę zaniża podaż dla
  // pracowników z customDuration < base, ale jest bezpieczne.
  const services = await prisma.service.findMany({
    where: { id: { in: serviceIds }, active: true },
  });
  if (services.length !== serviceIds.length) {
    throw new BadRequestError('Wybrana usługa nie istnieje lub jest nieaktywna.');
  }
  const requiredMinutes = services.reduce((acc, s) => acc + s.durationMinutes, 0);

  // Lista pracowników kandydatów.
  let candidateIds: number[];
  if (query.employeeId !== undefined) {
    const emp = await prisma.user.findUnique({
      where: { id: query.employeeId },
      include: { services: { select: { serviceId: true } } },
    });
    if (!emp || !emp.active || !emp.bookable) {
      throw new NotFoundError('Pracownik nie jest dostępny do rezerwacji.');
    }
    const ownedSet = new Set(emp.services.map((s) => s.serviceId));
    const missing = serviceIds.filter((id) => !ownedSet.has(id));
    if (missing.length > 0) {
      throw new BadRequestError('Pracownik nie wykonuje jednej z wybranych usług.');
    }
    candidateIds = [emp.id];
  } else {
    const candidates = await prisma.user.findMany({
      where: {
        active: true,
        bookable: true,
        AND: serviceIds.map((sid) => ({ services: { some: { serviceId: sid } } })),
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    candidateIds = candidates.map((c) => c.id);
  }

  if (candidateIds.length === 0) {
    return { date: query.date, slots: [] };
  }

  // Generuj sloty per pracownik.
  const dateMidnight = combineDateAndTime(query.date, '00:00');
  const weekday = dateMidnight.getDay();
  const now = new Date();
  const earliest = addMinutes(now, MIN_LEAD_TIME_MINUTES);

  const allSlots: SlotCandidate[] = [];

  for (const empId of candidateIds) {
    const windows = await computeWorkWindows(empId, query.date, weekday);
    if (windows.kind === 'DAY_OFF' || windows.windows.length === 0) continue;

    const empProfile = await prisma.user.findUnique({
      where: { id: empId },
      select: { id: true, firstName: true, lastName: true },
    });
    if (!empProfile) continue;

    // Wizyty pracownika w tym dniu (BOOKED/CONFIRMED).
    const dayStart = combineDateAndTime(query.date, '00:00');
    const dayEnd = combineDateAndTime(nextDayISO(query.date), '00:00');
    const busy = await prisma.appointment.findMany({
      where: {
        employeeId: empId,
        status: { in: ['BOOKED', 'CONFIRMED'] },
        startAt: { lt: dayEnd },
        endAt: { gt: dayStart },
      },
      select: { startAt: true, endAt: true },
      orderBy: { startAt: 'asc' },
    });

    for (const win of windows.windows) {
      let cursor = roundUpToGranularity(win.start);
      while (true) {
        const slotEnd = addMinutes(cursor, requiredMinutes);
        if (slotEnd.getTime() > win.end.getTime()) break;
        if (cursor.getTime() < earliest.getTime()) {
          cursor = addMinutes(cursor, SLOT_GRANULARITY_MINUTES);
          continue;
        }
        // Czy nie nakłada się z wizytą.
        const conflicts = busy.some(
          (b) => cursor.getTime() < b.endAt.getTime() && slotEnd.getTime() > b.startAt.getTime(),
        );
        if (!conflicts) {
          allSlots.push({
            startAt: cursor,
            endAt: slotEnd,
            employee: empProfile,
          });
        }
        cursor = addMinutes(cursor, SLOT_GRANULARITY_MINUTES);
      }
    }
  }

  // Deduplikacja po startAt — pierwszy pracownik wg ID wygrywa
  // (allSlots już posortowane wg kolejności iteracji candidateIds, czyli ASC).
  const uniqueByTime = new Map<number, SlotCandidate>();
  for (const s of allSlots) {
    const key = s.startAt.getTime();
    if (!uniqueByTime.has(key)) uniqueByTime.set(key, s);
  }

  const slots: PublicAvailabilitySlot[] = [...uniqueByTime.values()]
    .sort((a, b) => a.startAt.getTime() - b.startAt.getTime())
    .map((s) => ({
      startAt: s.startAt.toISOString(),
      endAt: s.endAt.toISOString(),
      employeeId: s.employee.id,
      employeeFirstName: s.employee.firstName,
      employeeLastName: s.employee.lastName,
    }));

  return { date: query.date, slots };
}

function roundUpToGranularity(d: Date): Date {
  const ms = SLOT_GRANULARITY_MINUTES * 60 * 1000;
  const t = d.getTime();
  const rem = t % ms;
  return rem === 0 ? d : new Date(t + (ms - rem));
}

function daysBetween(fromIso: string, toIso: string): number {
  const a = combineDateAndTime(fromIso, '00:00').getTime();
  const b = combineDateAndTime(toIso, '00:00').getTime();
  return Math.round((b - a) / (24 * 60 * 60 * 1000));
}

// ---------------------------------------------------------------------
// /public/bookings (POST)
// ---------------------------------------------------------------------

/**
 * Find-or-create klienta po znormalizowanym telefonie. Jeśli klient
 * istnieje i nie jest zanonimizowany — reuse; aktualizujemy imię/email
 * jeśli się zmieniły (klient mógł się np. wziąć ślub i zmienić nazwisko).
 * Zgody RODO/marketing zapisujemy zgodnie z aktualnym stanem checkboxów.
 *
 * Klient zanonimizowany (anonymizedAt != null) → 409 (RODO: nie wskrzeszamy
 * danych zapomnianego klienta).
 */
async function upsertPublicClient(
  tx: Prisma.TransactionClient,
  input: PublicBookingClient,
): Promise<{ id: number }> {
  const phone = normalizePhoneE164(input.phone);

  const existing = await tx.client.findUnique({ where: { phone } });
  if (existing) {
    if (existing.anonymizedAt) {
      throw new ConflictError(
        'Numer telefonu należy do klienta, którego dane zostały usunięte. Skontaktuj się z salonem.',
      );
    }

    const data: Prisma.ClientUpdateInput = {};
    let searchKeyDirty = false;

    if (existing.firstName !== input.firstName) {
      data.firstName = input.firstName;
      searchKeyDirty = true;
    }
    const newLastName = input.lastName ?? null;
    if (existing.lastName !== newLastName) {
      data.lastName = newLastName;
      searchKeyDirty = true;
    }
    const newEmail = input.email ?? null;
    if (existing.email !== newEmail) {
      data.email = newEmail;
      searchKeyDirty = true;
    }
    if (input.marketingConsent !== existing.marketingConsent) {
      data.marketingConsent = input.marketingConsent ?? false;
    }
    if (!existing.rodoConsent) {
      data.rodoConsent = true;
      data.rodoConsentAt = new Date();
    }
    // Locale: aktualizujemy jeśli klient wybrał coś jawnie i jest to inne
    // niż zapisane wcześniej. Brak `input.locale` → nie ruszamy (klient
    // mógł kiedyś wybrać EN i nie chcemy go cichcem przełączać na PL).
    if (input.locale && input.locale !== existing.locale) {
      data.locale = input.locale;
    }
    if (searchKeyDirty) {
      data.searchKey = buildClientSearchKey({
        firstName: data.firstName as string ?? existing.firstName,
        lastName: (data.lastName as string | null | undefined) ?? existing.lastName,
        email: (data.email as string | null | undefined) ?? existing.email,
      });
    }

    if (Object.keys(data).length > 0) {
      await tx.client.update({ where: { id: existing.id }, data });
    }
    return { id: existing.id };
  }

  const now = new Date();
  const created = await tx.client.create({
    data: {
      firstName: input.firstName,
      lastName: input.lastName ?? null,
      phone,
      email: input.email ?? null,
      marketingConsent: input.marketingConsent ?? false,
      rodoConsent: true, // wymagane przez schemat
      rodoConsentAt: now,
      locale: input.locale ?? 'PL',
      searchKey: buildClientSearchKey({
        firstName: input.firstName,
        lastName: input.lastName,
        email: input.email,
      }),
    },
  });
  return { id: created.id };
}

export async function createBooking(
  input: PublicBookingCreateRequest,
  ctx: Ctx,
): Promise<PublicBookingCreatedResponse> {
  // Telefon walidowany w upsertPublicClient (rzuca BadRequest jeśli błędny).
  // Tu wczesna walidacja, żeby nie tworzyć klienta przy błędnym slocie.

  const startAt = new Date(input.startAt);
  if (Number.isNaN(startAt.getTime())) {
    throw new BadRequestError('Nieprawidłowa data wizyty.');
  }

  // Lead time + horyzont.
  const now = new Date();
  if (startAt.getTime() < now.getTime() + MIN_LEAD_TIME_MINUTES * 60 * 1000) {
    throw new BadRequestError('Termin za blisko. Zarezerwuj z wyprzedzeniem.');
  }
  const today = dateOnlyLocal(now);
  const horizon = daysBetween(today, dateOnlyLocal(startAt));
  if (horizon < 0 || horizon > MAX_BOOKING_HORIZON_DAYS) {
    throw new BadRequestError('Termin poza dozwolonym horyzontem rezerwacji.');
  }

  // Pobierz pracownika i sprawdź dostępność.
  const employee = await prisma.user.findUnique({
    where: { id: input.employeeId },
    include: { services: true },
  });
  if (!employee || !employee.active || !employee.bookable) {
    throw new NotFoundError('Pracownik nie jest dostępny do rezerwacji.');
  }

  // Usługi: pobierz aktywne, sprawdź że pracownik je wykonuje, policz duration.
  const services = await prisma.service.findMany({
    where: { id: { in: input.serviceIds }, active: true },
  });
  if (services.length !== input.serviceIds.length) {
    throw new BadRequestError('Wybrana usługa nie istnieje lub jest nieaktywna.');
  }
  const ownedSet = new Set(employee.services.map((s) => s.serviceId));
  const missing = input.serviceIds.filter((id) => !ownedSet.has(id));
  if (missing.length > 0) {
    throw new BadRequestError('Pracownik nie wykonuje jednej z wybranych usług.');
  }

  // Override per-employee.
  const overrideMap = new Map(
    employee.services.map((s) => [s.serviceId, s] as const),
  );
  const resolved = input.serviceIds.map((sid, idx) => {
    const svc = services.find((s) => s.id === sid)!;
    const ov = overrideMap.get(sid);
    return {
      serviceId: sid,
      name: svc.name,
      durationMinutes: ov?.customDurationMinutes ?? svc.durationMinutes,
      price: ov?.customPrice ?? svc.price,
      order: idx,
    };
  });
  const totalDuration = resolved.reduce((acc, r) => acc + r.durationMinutes, 0);
  // totalPrice wyliczamy dopiero po zastosowaniu zniżki lojalnościowej
  // w transakcji (Faza 15). Tu liczymy tylko endAt do walidacji okna pracy.
  const endAt = addMinutes(startAt, totalDuration);

  // Walidacja okna pracy (sekcja 7 — wizyta MUSI mieścić się w oknie).
  const dayLocal = dateOnlyLocal(startAt);
  const weekday = startAt.getDay();
  const windowResult = await computeWorkWindows(employee.id, dayLocal, weekday);
  if (windowResult.kind === 'DAY_OFF') {
    throw new ConflictError('Pracownik nie pracuje w wybranym dniu.');
  }
  const fits = windowResult.windows.some(
    (w) => startAt >= w.start && endAt <= w.end,
  );
  if (!fits) {
    throw new ConflictError('Wybrany termin jest poza godzinami pracy pracownika.');
  }

  // Cancel token.
  const cancelToken = crypto.randomUUID();
  const cancelTokenExpiresAt = new Date(
    startAt.getTime() + CANCEL_TOKEN_VALID_DAYS * 24 * 60 * 60 * 1000,
  );

  const result = await prisma.$transaction(async (tx) => {
    // Find-or-create klienta.
    const client = await upsertPublicClient(tx, input.client);

    // Re-check kolizji w transakcji (race-condition guard, sekcja 7).
    const conflicts = await tx.appointment.findMany({
      where: {
        employeeId: employee.id,
        status: { in: ['BOOKED', 'CONFIRMED'] },
        startAt: { lt: endAt },
        endAt: { gt: startAt },
      },
      select: { id: true },
    });
    if (conflicts.length > 0) {
      throw new ConflictError(
        'Wybrany termin został właśnie zajęty. Wybierz inny.',
      );
    }

    // Faza 15: snapshot zniżki lojalnościowej (dla klienta istniejącego —
    // nowy klient ma 0 wizyt, więc brak zniżki, ale i tak liczymy żeby
    // utworzyć kartę). Pozycje dostają originalPrice + price po zniżce.
    const snap = await snapshotLoyaltyForCreate(client.id, resolved, tx);
    const totalPriceAfterDiscount = snap.priced.reduce(
      (acc, p) => acc.plus(p.price),
      new Prisma.Decimal(0),
    );

    return tx.appointment.create({
      data: {
        clientId: client.id,
        employeeId: employee.id,
        startAt,
        endAt,
        status: 'BOOKED',
        source: 'PUBLIC',
        cancelToken,
        cancelTokenExpiresAt,
        totalPrice: totalPriceAfterDiscount,
        totalDuration,
        discountPercent: snap.discountPercent,
        loyaltyTier: snap.loyaltyTier,
        services: {
          create: snap.priced.map((r) => ({
            serviceId: r.serviceId,
            durationMinutes: r.durationMinutes,
            price: r.price,
            originalPrice: r.originalPrice,
            order: r.order,
          })),
        },
      },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true } },
        services: { include: { service: { select: { name: true } } }, orderBy: { order: 'asc' } },
      },
    });
  });

  await audit({
    userId: null,
    action: 'public.booking.create',
    entity: 'Appointment',
    entityId: String(result.id),
    ip: ctx.ip,
    metadata: {
      clientId: result.clientId,
      employeeId: result.employeeId,
      services: input.serviceIds,
      startAt: result.startAt.toISOString(),
    },
  });

  enqueueBookingCreated({ appointmentId: result.id, source: 'PUBLIC' }).catch(
    (err: unknown) => logger.error({ err }, 'enqueueBookingCreated failed'),
  );

  return {
    appointmentId: result.id,
    cancelToken,
    cancelTokenExpiresAt: cancelTokenExpiresAt.toISOString(),
    startAt: result.startAt.toISOString(),
    endAt: result.endAt.toISOString(),
    totalPrice: result.totalPrice.toFixed(2),
    totalDuration: result.totalDuration,
    employee: result.employee,
    services: result.services.map((s) => ({
      id: s.id,
      serviceId: s.serviceId,
      name: s.service.name,
      durationMinutes: s.durationMinutes,
      price: s.price.toFixed(2),
    })),
  };
}

// ---------------------------------------------------------------------
// /public/bookings/:cancelToken (GET / cancel / reschedule)
// ---------------------------------------------------------------------

async function loadByToken(cancelToken: string) {
  const apt = await prisma.appointment.findUnique({
    where: { cancelToken },
    include: {
      employee: { select: { id: true, firstName: true, lastName: true } },
      client: { select: { firstName: true, lastName: true, phone: true } },
      services: { include: { service: { select: { name: true } } }, orderBy: { order: 'asc' } },
    },
  });
  if (!apt) throw new NotFoundError('Rezerwacja nie istnieje lub link wygasł.');
  if (apt.cancelTokenExpiresAt && apt.cancelTokenExpiresAt < new Date()) {
    throw new NotFoundError('Rezerwacja nie istnieje lub link wygasł.');
  }
  return apt;
}

export async function getByToken(cancelToken: string): Promise<PublicBookingDetail> {
  const apt = await loadByToken(cancelToken);
  return {
    id: apt.id,
    startAt: apt.startAt.toISOString(),
    endAt: apt.endAt.toISOString(),
    status: AppointmentStatusSchema.parse(apt.status),
    totalPrice: apt.totalPrice.toFixed(2),
    totalDuration: apt.totalDuration,
    employee: apt.employee,
    client: apt.client,
    services: apt.services.map((s) => ({
      id: s.id,
      serviceId: s.serviceId,
      name: s.service.name,
      durationMinutes: s.durationMinutes,
      price: s.price.toFixed(2),
    })),
  };
}

/**
 * Anuluje rezerwację po tokenie. Bez ograniczeń czasowych (decyzja Fazy 9 —
 * można anulować do startu wizyty). Po cancel token jest unieważniany
 * (cancelToken=null), żeby ten sam link nie pokazywał już strony rezerwacji.
 */
export async function cancelByToken(
  cancelToken: string,
  ctx: Ctx,
): Promise<{ id: number; cancelledAt: string }> {
  const apt = await loadByToken(cancelToken);

  if (apt.status === 'CANCELLED') {
    throw new ConflictError('Rezerwacja jest już anulowana.');
  }
  if (apt.status === 'COMPLETED' || apt.status === 'NO_SHOW') {
    throw new ConflictError('Tej rezerwacji nie można już anulować.');
  }
  if (apt.startAt.getTime() <= Date.now()) {
    throw new ConflictError('Rezerwacja już się rozpoczęła. Skontaktuj się z salonem.');
  }

  const updated = await prisma.appointment.update({
    where: { id: apt.id },
    data: {
      status: 'CANCELLED',
      cancelledAt: new Date(),
      cancelledReason: 'public_link',
      cancelToken: null,
      cancelTokenExpiresAt: null,
    },
  });

  await audit({
    userId: null,
    action: 'public.booking.cancel',
    entity: 'Appointment',
    entityId: String(apt.id),
    ip: ctx.ip,
    metadata: { startAt: apt.startAt.toISOString() },
  });

  enqueueAppointmentCancelled({ appointmentId: apt.id, source: 'PUBLIC' }).catch(
    (err: unknown) => logger.error({ err }, 'enqueueAppointmentCancelled failed'),
  );

  return {
    id: updated.id,
    cancelledAt: updated.cancelledAt!.toISOString(),
  };
}

/**
 * Przekłada rezerwację na nowy termin. Pracownik i usługi pozostają
 * (decyzja Fazy 9). Token zostaje aktywny — klient może jeszcze raz
 * przełożyć / anulować (z aktualizowanym `cancelTokenExpiresAt`).
 */
export async function rescheduleByToken(
  cancelToken: string,
  input: PublicBookingRescheduleRequest,
  ctx: Ctx,
): Promise<PublicBookingCreatedResponse> {
  const apt = await loadByToken(cancelToken);

  if (apt.status === 'CANCELLED') {
    throw new ConflictError('Anulowanej rezerwacji nie można przełożyć.');
  }
  if (apt.status === 'COMPLETED' || apt.status === 'NO_SHOW') {
    throw new ConflictError('Tej rezerwacji nie można już przełożyć.');
  }
  if (apt.startAt.getTime() <= Date.now()) {
    throw new ConflictError('Rezerwacja już się rozpoczęła. Skontaktuj się z salonem.');
  }

  const newStartAt = new Date(input.startAt);
  if (Number.isNaN(newStartAt.getTime())) {
    throw new BadRequestError('Nieprawidłowa data wizyty.');
  }

  // Lead time + horyzont (jak przy create).
  const now = new Date();
  if (newStartAt.getTime() < now.getTime() + MIN_LEAD_TIME_MINUTES * 60 * 1000) {
    throw new BadRequestError('Termin za blisko. Wybierz inny.');
  }
  const today = dateOnlyLocal(now);
  const horizon = daysBetween(today, dateOnlyLocal(newStartAt));
  if (horizon < 0 || horizon > MAX_BOOKING_HORIZON_DAYS) {
    throw new BadRequestError('Termin poza dozwolonym horyzontem rezerwacji.');
  }

  const newEndAt = addMinutes(newStartAt, apt.totalDuration);

  // Walidacja okna pracy.
  const dayLocal = dateOnlyLocal(newStartAt);
  const weekday = newStartAt.getDay();
  const windowResult = await computeWorkWindows(apt.employeeId, dayLocal, weekday);
  if (windowResult.kind === 'DAY_OFF') {
    throw new ConflictError('Pracownik nie pracuje w wybranym dniu.');
  }
  const fits = windowResult.windows.some(
    (w) => newStartAt >= w.start && newEndAt <= w.end,
  );
  if (!fits) {
    throw new ConflictError('Wybrany termin jest poza godzinami pracy pracownika.');
  }

  // Sprawdź kolizje (z wykluczeniem własnej wizyty).
  const conflicts = await findOverlapping(apt.employeeId, newStartAt, newEndAt, apt.id);
  if (conflicts.length > 0) {
    throw new ConflictError('Wybrany termin koliduje z inną wizytą. Wybierz inny.');
  }

  const newCancelTokenExpiresAt = new Date(
    newStartAt.getTime() + CANCEL_TOKEN_VALID_DAYS * 24 * 60 * 60 * 1000,
  );

  const updated = await prisma.$transaction(async (tx) => {
    // Re-check kolizji w transakcji.
    const fresh = await tx.appointment.findMany({
      where: {
        employeeId: apt.employeeId,
        status: { in: ['BOOKED', 'CONFIRMED'] },
        startAt: { lt: newEndAt },
        endAt: { gt: newStartAt },
        NOT: { id: apt.id },
      },
      select: { id: true },
    });
    if (fresh.length > 0) {
      throw new ConflictError('Wybrany termin został właśnie zajęty. Wybierz inny.');
    }

    return tx.appointment.update({
      where: { id: apt.id },
      data: {
        startAt: newStartAt,
        endAt: newEndAt,
        cancelTokenExpiresAt: newCancelTokenExpiresAt,
      },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true } },
        services: { include: { service: { select: { name: true } } }, orderBy: { order: 'asc' } },
      },
    });
  });

  await audit({
    userId: null,
    action: 'public.booking.reschedule',
    entity: 'Appointment',
    entityId: String(apt.id),
    ip: ctx.ip,
    metadata: {
      from: apt.startAt.toISOString(),
      to: newStartAt.toISOString(),
    },
  });

  enqueueAppointmentRescheduled({ appointmentId: apt.id, source: 'PUBLIC' }).catch(
    (err: unknown) => logger.error({ err }, 'enqueueAppointmentRescheduled failed'),
  );

  return {
    appointmentId: updated.id,
    cancelToken,
    cancelTokenExpiresAt: newCancelTokenExpiresAt.toISOString(),
    startAt: updated.startAt.toISOString(),
    endAt: updated.endAt.toISOString(),
    totalPrice: updated.totalPrice.toFixed(2),
    totalDuration: updated.totalDuration,
    employee: updated.employee,
    services: updated.services.map((s) => ({
      id: s.id,
      serviceId: s.serviceId,
      name: s.service.name,
      durationMinutes: s.durationMinutes,
      price: s.price.toFixed(2),
    })),
  };
}
