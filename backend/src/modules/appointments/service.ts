import { Prisma } from '@prisma/client';
import {
  AppointmentStatusSchema,
  AppointmentSourceSchema,
  ExceptionTypeSchema,
  LoyaltyTierSchema,
  type AppointmentCreateRequest,
  type AppointmentDiscount,
  type AppointmentItem,
  type AppointmentListQuery,
  type AppointmentUpdateRequest,
  type AppointmentWarning,
  type ConflictingAppointment,
  type Role,
} from '@crm/shared';
import { logger } from '../../infra/logger.js';
import { prisma } from '../../infra/prisma.js';
import {
  recordCompletedVisit,
  rollbackCompletedVisit,
  snapshotLoyaltyForCreate,
} from '../loyalty/service.js';
import { env } from '../../config/env.js';
import {
  enqueueAppointmentCancelled,
  enqueueBookingCreated,
} from '../notifications/service.js';
import { audit } from '../../utils/audit.js';
import {
  mainNoteVisibilityFilter,
  toMainNotePreview,
} from '../clientNotes/service.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../utils/errors.js';
import {
  addMinutes,
  combineDateAndTime,
  dateOnlyLocal,
  nextDayISO,
  timeOfDayLocal,
} from '../../utils/time.js';

type ActorCtx = {
  actorId: number;
  actorRole: Role;
  ip: string | null;
};

// ---------------------------------------------------------------------
// Mapowanie do DTO
// ---------------------------------------------------------------------

const MAIN_NOTE_INCLUDE_FOR_APPOINTMENT = {
  author: { select: { id: true, firstName: true, lastName: true } },
  lastEditedBy: { select: { id: true, firstName: true, lastName: true } },
} as const;

/**
 * Faza 18: `client` zawiera `mainNote` filtrowaną wg visibility dla viewera.
 * Wszystkie operacje (list/get/create/update/cancel/complete/no-show)
 * używają tej funkcji — viewer to actor (z `ctx`) albo zalogowany użytkownik
 * (`{id, role}`). Wynik `mainNote` jest `null` jeśli notatka nie istnieje
 * lub viewer jej nie widzi (visibility=EMPLOYEE i viewer ≠ autor, ≠ ADMIN).
 */
function buildAppointmentInclude(viewer: { id: number; role: Role }) {
  return {
    client: {
      select: {
        id: true,
        firstName: true,
        lastName: true,
        phone: true,
        anonymizedAt: true,
        mainNote: {
          where: mainNoteVisibilityFilter(viewer) ?? undefined,
          include: MAIN_NOTE_INCLUDE_FOR_APPOINTMENT,
        },
      },
    },
    employee: {
      select: { id: true, firstName: true, lastName: true, color: true },
    },
    services: {
      include: { service: { select: { name: true } } },
      orderBy: { order: 'asc' as const },
    },
  } satisfies Prisma.AppointmentInclude;
}

type AppointmentRowFull = Prisma.AppointmentGetPayload<{
  include: ReturnType<typeof buildAppointmentInclude>;
}>;

function buildDiscountSummary(r: AppointmentRowFull): AppointmentDiscount {
  // Suma originalPrice (z fallbackiem do price dla pozycji sprzed F15 lub
  // pozycji bez zniżki). Suma price = totalPrice wizyty (post-discount).
  // amount = max(0, originalTotal - totalPaid) — w przyszłości jeśli ktoś
  // zniweluje zniżkę edytem, nie pokazujemy ujemnej kwoty.
  let originalTotal = new Prisma.Decimal(0);
  let paidTotal = new Prisma.Decimal(0);
  for (const s of r.services) {
    originalTotal = originalTotal.add(s.originalPrice ?? s.price);
    paidTotal = paidTotal.add(s.price);
  }
  const amount = originalTotal.sub(paidTotal);
  const amountFixed = amount.lessThan(0) ? '0.00' : amount.toFixed(2);
  return {
    percent: r.discountPercent,
    loyaltyTier: LoyaltyTierSchema.parse(r.loyaltyTier),
    amount: amountFixed,
    originalTotalPrice: originalTotal.toFixed(2),
  };
}

function toItem(r: AppointmentRowFull): AppointmentItem {
  return {
    id: r.id,
    clientId: r.clientId,
    employeeId: r.employeeId,
    startAt: r.startAt.toISOString(),
    endAt: r.endAt.toISOString(),
    status: AppointmentStatusSchema.parse(r.status),
    source: AppointmentSourceSchema.parse(r.source),
    totalPrice: r.totalPrice.toFixed(2),
    totalDuration: r.totalDuration,
    cancelledAt: r.cancelledAt?.toISOString() ?? null,
    cancelledReason: r.cancelledReason,
    completedAt: r.completedAt?.toISOString() ?? null,
    completedById: r.completedById,
    client: {
      id: r.client.id,
      firstName: r.client.firstName,
      lastName: r.client.lastName,
      phone: r.client.phone,
      anonymizedAt: r.client.anonymizedAt?.toISOString() ?? null,
      mainNote: r.client.mainNote ? toMainNotePreview(r.client.mainNote) : null,
    },
    employee: {
      id: r.employee.id,
      firstName: r.employee.firstName,
      lastName: r.employee.lastName,
      color: r.employee.color,
    },
    services: r.services.map((s) => ({
      id: s.id,
      serviceId: s.serviceId,
      name: s.service.name,
      durationMinutes: s.durationMinutes,
      price: s.price.toFixed(2),
      originalPrice: s.originalPrice ? s.originalPrice.toFixed(2) : null,
      order: s.order,
    })),
    discount: buildDiscountSummary(r),
  };
}

// ---------------------------------------------------------------------
// Walidacja biznesowa (warnings)
// ---------------------------------------------------------------------

type ResolvedService = {
  serviceId: number;
  name: string;
  durationMinutes: number;
  price: Prisma.Decimal;
  order: number;
};

/**
 * Pobiera usługi po `serviceIds` zachowując kolejność z wejścia.
 * Stosuje override z EmployeeService (customDurationMinutes / customPrice),
 * jeśli zdefiniowany dla pary (employee, service). Brakujące usługi → 404.
 */
async function resolveServices(
  employeeId: number,
  inputs: AppointmentCreateRequest['services'],
): Promise<ResolvedService[]> {
  const ids = inputs.map((i) => i.serviceId);
  const unique = new Set(ids);
  if (unique.size !== ids.length) {
    throw new BadRequestError('Powtórzona usługa w wizycie.');
  }

  const services = await prisma.service.findMany({
    where: { id: { in: ids } },
  });
  if (services.length !== ids.length) {
    const found = new Set(services.map((s) => s.id));
    const missing = ids.filter((i) => !found.has(i));
    throw new NotFoundError(`Usługa nie istnieje: ${missing.join(', ')}.`);
  }

  const overrides = await prisma.employeeService.findMany({
    where: { userId: employeeId, serviceId: { in: ids } },
  });
  const overrideMap = new Map(overrides.map((o) => [o.serviceId, o]));

  return inputs.map((inp, idx) => {
    const svc = services.find((s) => s.id === inp.serviceId)!;
    const ov = overrideMap.get(inp.serviceId);
    return {
      serviceId: svc.id,
      name: svc.name,
      durationMinutes: ov?.customDurationMinutes ?? svc.durationMinutes,
      price: ov?.customPrice ?? svc.price,
      order: inp.order ?? idx,
    };
  });
}

type WorkWindowsResult =
  | { kind: 'OPEN'; windows: Array<{ start: Date; end: Date }> }
  | { kind: 'DAY_OFF'; exceptionType: 'VACATION' | 'SICK_LEAVE' | 'TIME_OFF' };

/**
 * Wyznacza okna pracy pracownika dla konkretnego dnia (lokalnie):
 * - VACATION/SICK_LEAVE/TIME_OFF wygrywają i blokują cały dzień,
 * - REPLACE zastępuje stały grafik tego dnia,
 * - EXTRA_DAY dokłada okno (kumuluje się ze stałym grafikiem),
 * - bez wyjątków — okna ze stałego grafiku.
 *
 * Nie sprawdza `validFrom/validTo` Schedule (MVP: jeden aktywny grafik).
 */
async function computeWorkWindows(
  employeeId: number,
  dateLocalISO: string,
  weekday: number,
): Promise<WorkWindowsResult> {
  const exceptions = await prisma.scheduleException.findMany({
    where: {
      userId: employeeId,
      // exception.date jest 00:00 UTC → porównujemy po stringu YYYY-MM-DD
      // przez range [date, date+1).
      date: {
        gte: new Date(`${dateLocalISO}T00:00:00.000Z`),
        lt: new Date(`${nextDayISO(dateLocalISO)}T00:00:00.000Z`),
      },
    },
  });

  const offType = exceptions.find((e) =>
    e.type === 'VACATION' || e.type === 'SICK_LEAVE' || e.type === 'TIME_OFF',
  );
  if (offType) {
    return {
      kind: 'DAY_OFF',
      exceptionType: offType.type as 'VACATION' | 'SICK_LEAVE' | 'TIME_OFF',
    };
  }

  const replace = exceptions.find((e) => e.type === 'REPLACE');
  const extras = exceptions.filter((e) => e.type === 'EXTRA_DAY');

  let windows: Array<{ start: Date; end: Date }> = [];

  if (replace && replace.startTime && replace.endTime) {
    windows.push({
      start: combineDateAndTime(dateLocalISO, replace.startTime),
      end: combineDateAndTime(dateLocalISO, replace.endTime),
    });
  } else {
    const blocks = await prisma.schedule.findMany({
      where: { userId: employeeId, weekday, validTo: null },
    });
    windows = blocks.map((b) => ({
      start: combineDateAndTime(dateLocalISO, b.startTime),
      end: combineDateAndTime(dateLocalISO, b.endTime),
    }));
  }

  for (const ex of extras) {
    if (ex.startTime && ex.endTime) {
      windows.push({
        start: combineDateAndTime(dateLocalISO, ex.startTime),
        end: combineDateAndTime(dateLocalISO, ex.endTime),
      });
    }
  }

  return { kind: 'OPEN', windows };
}

async function findOverlapping(
  employeeId: number,
  startAt: Date,
  endAt: Date,
  excludeId?: number,
): Promise<ConflictingAppointment[]> {
  const where: Prisma.AppointmentWhereInput = {
    employeeId,
    status: { in: ['BOOKED', 'CONFIRMED'] },
    startAt: { lt: endAt },
    endAt: { gt: startAt },
  };
  if (excludeId !== undefined) where.NOT = { id: excludeId };

  const rows = await prisma.appointment.findMany({
    where,
    include: { client: { select: { firstName: true, lastName: true } } },
    orderBy: { startAt: 'asc' },
  });
  return rows.map((a) => ({
    id: a.id,
    startAt: a.startAt.toISOString(),
    endAt: a.endAt.toISOString(),
    status: a.status as ConflictingAppointment['status'],
    clientName: `${a.client.firstName}${a.client.lastName ? ` ${a.client.lastName}` : ''}`,
  }));
}

type ValidationContext = {
  employeeId: number;
  startAt: Date;
  resolved: ResolvedService[];
  excludeAppointmentId?: number;
};

async function validateBusiness(ctx: ValidationContext): Promise<{
  warnings: AppointmentWarning[];
  totalDuration: number;
  totalPrice: Prisma.Decimal;
  endAt: Date;
}> {
  const employee = await prisma.user.findUnique({ where: { id: ctx.employeeId } });
  if (!employee) throw new NotFoundError('Pracownik nie istnieje.');

  const totalDuration = ctx.resolved.reduce((acc, r) => acc + r.durationMinutes, 0);
  const totalPrice = ctx.resolved.reduce(
    (acc, r) => acc.plus(r.price),
    new Prisma.Decimal(0),
  );
  const endAt = addMinutes(ctx.startAt, totalDuration);

  const warnings: AppointmentWarning[] = [];

  if (!employee.active) {
    warnings.push({
      code: 'EMPLOYEE_INACTIVE',
      message: 'Pracownik jest dezaktywowany.',
    });
  }
  if (!employee.bookable) {
    warnings.push({
      code: 'EMPLOYEE_NOT_BOOKABLE',
      message: 'Pracownik nie jest oznaczony jako bookable (nie wykonuje usług).',
    });
  }

  // Sprawdzenie specjalizacji.
  const specializations = await prisma.employeeService.findMany({
    where: { userId: ctx.employeeId, serviceId: { in: ctx.resolved.map((r) => r.serviceId) } },
    select: { serviceId: true },
  });
  const specSet = new Set(specializations.map((s) => s.serviceId));
  const missing = ctx.resolved.filter((r) => !specSet.has(r.serviceId));
  if (missing.length > 0) {
    warnings.push({
      code: 'SERVICE_NOT_OFFERED',
      serviceIds: missing.map((m) => m.serviceId),
      message: `Pracownik nie ma w specjalizacjach: ${missing.map((m) => m.name).join(', ')}.`,
    });
  }

  // Wizyta w przeszłości (start < now). Recepcja może zapisywać wstecz, ale ostrzegamy.
  if (ctx.startAt.getTime() < Date.now()) {
    warnings.push({
      code: 'PAST_DATETIME',
      message: 'Wizyta zaczyna się w przeszłości.',
    });
  }

  // Okna pracy.
  const dayLocal = dateOnlyLocal(ctx.startAt);
  const weekday = ctx.startAt.getDay();
  const windowResult = await computeWorkWindows(ctx.employeeId, dayLocal, weekday);

  if (windowResult.kind === 'DAY_OFF') {
    warnings.push({
      code: 'EXCEPTION_DAY_OFF',
      exceptionType: ExceptionTypeSchema.parse(windowResult.exceptionType),
      message: `Pracownik ma w tym dniu wyjątek: ${windowResult.exceptionType}.`,
    });
  } else {
    const fits = windowResult.windows.some(
      (w) => ctx.startAt >= w.start && endAt <= w.end,
    );
    if (!fits) {
      warnings.push({
        code: 'OUT_OF_SCHEDULE',
        message: 'Wizyta wykracza poza godziny pracy pracownika.',
      });
    }
  }

  // Kolizje.
  const collisions = await findOverlapping(
    ctx.employeeId,
    ctx.startAt,
    endAt,
    ctx.excludeAppointmentId,
  );
  if (collisions.length > 0) {
    warnings.push({
      code: 'OVERLAP',
      appointments: collisions,
      message: `Wizyta nakłada się z ${collisions.length} inną/innymi.`,
    });
  }

  return { warnings, totalDuration, totalPrice, endAt };
}

// ---------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------

export async function list(
  query: AppointmentListQuery,
  viewer: { id: number; role: Role },
): Promise<AppointmentItem[]> {
  const where: Prisma.AppointmentWhereInput = {};

  // EMPLOYEE widzi wyłącznie własny kalendarz (matryca RBAC, sekcja 6 CLAUDE.md).
  if (viewer.role === 'EMPLOYEE') {
    where.employeeId = viewer.id;
  } else if (query.employeeId !== undefined) {
    where.employeeId = query.employeeId;
  }

  if (query.clientId !== undefined) where.clientId = query.clientId;
  if (query.status !== undefined) where.status = query.status;

  if (query.from || query.to) {
    where.startAt = {};
    if (query.from) {
      (where.startAt as Prisma.DateTimeFilter).gte = combineDateAndTime(query.from, '00:00');
    }
    if (query.to) {
      // Inkluzywnie cały dzień `to` — granica = początek dnia następnego.
      (where.startAt as Prisma.DateTimeFilter).lt = combineDateAndTime(
        nextDayISO(query.to),
        '00:00',
      );
    }
  }

  const rows = await prisma.appointment.findMany({
    where,
    include: buildAppointmentInclude(viewer),
    orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
  });

  return rows.map(toItem);
}

export async function get(id: number, viewer: { id: number; role: Role }): Promise<AppointmentItem> {
  const row = await prisma.appointment.findUnique({
    where: { id },
    include: buildAppointmentInclude(viewer),
  });
  if (!row) throw new NotFoundError('Wizyta nie istnieje.');
  if (viewer.role === 'EMPLOYEE' && row.employeeId !== viewer.id) {
    throw new ForbiddenError('Pracownik widzi tylko własne wizyty.');
  }
  return toItem(row);
}

export async function create(
  input: AppointmentCreateRequest,
  ctx: ActorCtx,
): Promise<AppointmentItem> {
  // Klient musi istnieć i nie być zanonimizowany.
  const client = await prisma.client.findUnique({ where: { id: input.clientId } });
  if (!client) throw new NotFoundError('Klient nie istnieje.');
  if (client.anonymizedAt) {
    throw new ConflictError('Nie można tworzyć wizyt dla zanonimizowanego klienta.');
  }

  const startAt = new Date(input.startAt);
  if (Number.isNaN(startAt.getTime())) {
    throw new BadRequestError('Nieprawidłowa data wizyty.');
  }

  const resolved = await resolveServices(input.employeeId, input.services);

  const validation = await validateBusiness({
    employeeId: input.employeeId,
    startAt,
    resolved,
  });

  // EMPLOYEE może tworzyć wizyty wyłącznie sobie (RBAC: pracownik tworzy
  // własne — np. dopisuje walk-ina; nie cudze).
  if (ctx.actorRole === 'EMPLOYEE' && input.employeeId !== ctx.actorId) {
    throw new ForbiddenError('Pracownik może tworzyć wizyty tylko sobie.');
  }

  const force = input.force ?? false;
  const status = input.status ?? 'BOOKED';

  if (validation.warnings.length > 0 && !force) {
    throw new ConflictError(
      'Wizyta wymaga potwierdzenia (zignorowania ostrzeżeń).',
      { warnings: validation.warnings },
    );
  }

  const created = await prisma.$transaction(async (tx) => {
    // Re-check kolizji bezpośrednio przed insertem (race-condition guard).
    // Re-checkujemy tylko OVERLAP — pozostałe ostrzeżenia są stabilne (grafik
    // się nie zmieni w międzyczasie znacząco). Użytkownik świadomie odpalił
    // POST z force=true mając te ostrzeżenia w ręku.
    const lastMinute = await tx.appointment.findMany({
      where: {
        employeeId: input.employeeId,
        status: { in: ['BOOKED', 'CONFIRMED'] },
        startAt: { lt: validation.endAt },
        endAt: { gt: startAt },
      },
      select: { id: true },
    });
    if (lastMinute.length > 0 && !force) {
      // Niemożliwe — sprawdzaliśmy wyżej. Asercja na wszelki wypadek.
      throw new ConflictError('Slot zajęty.');
    }

    // Faza 15: snapshot zniżki lojalnościowej. `snapshotLoyaltyForCreate`
    // czyta kartę klienta w tej samej transakcji (find-or-create) i liczy
    // effectiveDiscountPercent. Pozycje dostają originalPrice + price po
    // zniżce; totalPrice wizyty to suma price (po zniżce).
    const snap = await snapshotLoyaltyForCreate(input.clientId, resolved, tx);
    const totalPriceAfterDiscount = snap.priced.reduce(
      (acc, p) => acc.plus(p.price),
      new Prisma.Decimal(0),
    );

    return tx.appointment.create({
      data: {
        clientId: input.clientId,
        employeeId: input.employeeId,
        startAt,
        endAt: validation.endAt,
        status,
        source: 'STAFF',
        totalPrice: totalPriceAfterDiscount,
        totalDuration: validation.totalDuration,
        discountPercent: snap.discountPercent,
        loyaltyTier: snap.loyaltyTier,
        services: {
          create: snap.priced.map((r, idx) => ({
            serviceId: r.serviceId,
            durationMinutes: r.durationMinutes,
            price: r.price,
            originalPrice: r.originalPrice,
            order: r.order ?? idx,
          })),
        },
      },
      include: buildAppointmentInclude({ id: ctx.actorId, role: ctx.actorRole }),
    });
  });

  await audit({
    userId: ctx.actorId,
    action: 'appointment.create',
    entity: 'Appointment',
    entityId: String(created.id),
    ip: ctx.ip,
    metadata: {
      clientId: input.clientId,
      employeeId: input.employeeId,
      startAt: created.startAt.toISOString(),
      services: resolved.map((r) => r.serviceId),
      forced: force,
      warnings: validation.warnings.map((w) => w.code),
    },
  });

  // Powiadomienia (Faza 10) — best-effort, błąd nie blokuje tworzenia wizyty.
  enqueueBookingCreated({ appointmentId: created.id, source: 'STAFF' }).catch(
    (err: unknown) => logger.error({ err }, 'enqueueBookingCreated failed'),
  );

  return toItem(created);
}

export async function update(
  id: number,
  input: AppointmentUpdateRequest,
  ctx: ActorCtx,
): Promise<AppointmentItem> {
  const current = await prisma.appointment.findUnique({
    where: { id },
    include: { services: true },
  });
  if (!current) throw new NotFoundError('Wizyta nie istnieje.');

  // EMPLOYEE może edytować wyłącznie własne wizyty (i nie może ich
  // przepisać innemu pracownikowi).
  if (ctx.actorRole === 'EMPLOYEE') {
    if (current.employeeId !== ctx.actorId) {
      throw new ForbiddenError('Pracownik może edytować tylko własne wizyty.');
    }
    if (input.employeeId !== undefined && input.employeeId !== ctx.actorId) {
      throw new ForbiddenError('Pracownik nie może przekazać wizyty innej osobie.');
    }
  }

  // Wizyt w stanie terminalnym (CANCELLED/COMPLETED/NO_SHOW) nie można
  // tu już edytować — to dedykowane endpointy.
  if (
    current.status === 'CANCELLED' ||
    current.status === 'COMPLETED' ||
    current.status === 'NO_SHOW'
  ) {
    throw new ConflictError('Nie można edytować wizyty w stanie terminalnym.');
  }

  const newEmployeeId = input.employeeId ?? current.employeeId;
  const newStartAt = input.startAt ? new Date(input.startAt) : current.startAt;
  if (Number.isNaN(newStartAt.getTime())) {
    throw new BadRequestError('Nieprawidłowa data wizyty.');
  }

  // Usługi: jeśli podane → resolve od nowa; jeśli nie → użyj snapshotów.
  let resolved: ResolvedService[];
  if (input.services !== undefined) {
    resolved = await resolveServices(newEmployeeId, input.services);
  } else {
    // Re-resolve istniejących pozycji (zachowujemy snapshoty bez zmiany).
    resolved = current.services.map((s, idx) => ({
      serviceId: s.serviceId,
      name: '', // nieistotne — i tak używamy do walidacji+sumy
      durationMinutes: s.durationMinutes,
      price: s.price,
      order: s.order ?? idx,
    }));
  }

  // Walidacja biznesowa wymagana, jeśli zmienia się slot/employee/usługi.
  const slotChanged =
    input.startAt !== undefined ||
    input.employeeId !== undefined ||
    input.services !== undefined;

  let totalDuration = current.totalDuration;
  let totalPrice: Prisma.Decimal | number = current.totalPrice;
  let endAt = current.endAt;
  let warnings: AppointmentWarning[] = [];

  if (slotChanged) {
    const validation = await validateBusiness({
      employeeId: newEmployeeId,
      startAt: newStartAt,
      resolved,
      excludeAppointmentId: id,
    });
    warnings = validation.warnings;
    totalDuration = validation.totalDuration;
    totalPrice = validation.totalPrice;
    endAt = validation.endAt;

    if (warnings.length > 0 && !(input.force ?? false)) {
      throw new ConflictError(
        'Zmiana wizyty wymaga potwierdzenia (zignorowania ostrzeżeń).',
        { warnings },
      );
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    let nextDiscountPercent: number | undefined;
    let nextLoyaltyTier: number | undefined;
    let nextTotalPrice: Prisma.Decimal | number | undefined =
      slotChanged ? (totalPrice as Prisma.Decimal | number) : undefined;

    if (input.services !== undefined) {
      // Faza 15: services się zmieniły → re-snapshot zniżki na aktualnym
      // stanie karty (klient mógł w międzyczasie zaliczyć wizytę i wejść
      // na wyższy tier). Stare pozycje są kasowane, nowe dostają ceny po
      // zniżce wyliczonej teraz.
      const snap = await snapshotLoyaltyForCreate(current.clientId, resolved, tx);
      nextDiscountPercent = snap.discountPercent;
      nextLoyaltyTier = snap.loyaltyTier;
      nextTotalPrice = snap.priced.reduce(
        (acc, p) => acc.plus(p.price),
        new Prisma.Decimal(0),
      );
      await tx.appointmentService.deleteMany({ where: { appointmentId: id } });
      await tx.appointmentService.createMany({
        data: snap.priced.map((r, idx) => ({
          appointmentId: id,
          serviceId: r.serviceId,
          durationMinutes: r.durationMinutes,
          price: r.price,
          originalPrice: r.originalPrice,
          order: r.order ?? idx,
        })),
      });
    }

    const data: Prisma.AppointmentUpdateInput = {};
    if (input.startAt !== undefined) data.startAt = newStartAt;
    if (slotChanged) {
      data.endAt = endAt;
      data.totalDuration = totalDuration;
      if (nextTotalPrice !== undefined) data.totalPrice = nextTotalPrice;
    }
    if (nextDiscountPercent !== undefined) data.discountPercent = nextDiscountPercent;
    if (nextLoyaltyTier !== undefined) data.loyaltyTier = nextLoyaltyTier;
    if (input.employeeId !== undefined) {
      data.employee = { connect: { id: newEmployeeId } };
    }
    if (input.status !== undefined) data.status = input.status;

    return tx.appointment.update({
      where: { id },
      data,
      include: buildAppointmentInclude({ id: ctx.actorId, role: ctx.actorRole }),
    });
  });

  await audit({
    userId: ctx.actorId,
    action: 'appointment.update',
    entity: 'Appointment',
    entityId: String(id),
    ip: ctx.ip,
    metadata: {
      fields: Object.keys(input).filter((k) => k !== 'force'),
      forced: input.force ?? false,
      warnings: warnings.map((w) => w.code),
    },
  });

  return toItem(updated);
}

export async function cancel(
  id: number,
  reason: string | null | undefined,
  ctx: ActorCtx,
): Promise<AppointmentItem> {
  const current = await prisma.appointment.findUnique({ where: { id } });
  if (!current) throw new NotFoundError('Wizyta nie istnieje.');
  if (current.status === 'CANCELLED') {
    throw new ConflictError('Wizyta jest już anulowana.');
  }
  if (current.status === 'COMPLETED' || current.status === 'NO_SHOW') {
    throw new ConflictError('Nie można anulować wizyty w stanie terminalnym.');
  }
  if (ctx.actorRole === 'EMPLOYEE' && current.employeeId !== ctx.actorId) {
    throw new ForbiddenError('Pracownik może anulować tylko własne wizyty.');
  }

  const updated = await prisma.appointment.update({
    where: { id },
    data: {
      status: 'CANCELLED',
      cancelledAt: new Date(),
      cancelledReason: reason ?? null,
    },
    include: buildAppointmentInclude({ id: ctx.actorId, role: ctx.actorRole }),
  });

  await audit({
    userId: ctx.actorId,
    action: 'appointment.cancel',
    entity: 'Appointment',
    entityId: String(id),
    ip: ctx.ip,
    metadata: { reason: reason ?? null, employeeId: current.employeeId },
  });

  enqueueAppointmentCancelled({ appointmentId: id, source: 'STAFF' }).catch(
    (err: unknown) => logger.error({ err }, 'enqueueAppointmentCancelled failed'),
  );

  return toItem(updated);
}

export async function complete(
  id: number,
  ctx: ActorCtx,
  options: { force?: boolean } = {},
): Promise<AppointmentItem> {
  const current = await prisma.appointment.findUnique({ where: { id } });
  if (!current) throw new NotFoundError('Wizyta nie istnieje.');
  if (current.status === 'COMPLETED') {
    throw new ConflictError('Wizyta jest już oznaczona jako zakończona.');
  }
  if (current.status === 'CANCELLED' || current.status === 'NO_SHOW') {
    throw new ConflictError('Nie można zakończyć wizyty w stanie terminalnym.');
  }
  if (ctx.actorRole === 'EMPLOYEE' && current.employeeId !== ctx.actorId) {
    throw new ForbiddenError('Pracownik może zakończyć tylko własne wizyty.');
  }

  // Faza 19 — walidacja zaległości. Wizyta starsza niż OVERDUE_COMPLETION_DAYS
  // od `startAt` może być zatwierdzona TYLKO przez ADMIN-a z flagą force=true
  // (wentyl bezpieczeństwa, decyzja użytkownika). EMPLOYEE/RECEPTION dostają
  // 409 z details: { ageInDays, threshold } — frontend renderuje "poproś admina".
  const ageMs = Date.now() - current.startAt.getTime();
  const ageInDays = Math.floor(ageMs / 86_400_000);
  const threshold = env.OVERDUE_COMPLETION_DAYS;
  const isOverdue = ageInDays > threshold;
  const force = options.force ?? false;

  if (isOverdue) {
    if (ctx.actorRole !== 'ADMIN') {
      throw new ConflictError(
        `Wizyta sprzed ${ageInDays} dni może być zatwierdzona tylko przez administratora.`,
        {
          code: 'OVERDUE_COMPLETION',
          ageInDays,
          threshold,
        },
      );
    }
    if (!force) {
      throw new ConflictError(
        `Wizyta sprzed ${ageInDays} dni — wymaga potwierdzenia (force=true).`,
        {
          code: 'OVERDUE_COMPLETION',
          ageInDays,
          threshold,
        },
      );
    }
  }

  // Faza 15 + 19: update statusu + zapis completedAt/completedById +
  // inkrement karty lojalnościowej w jednej transakcji.
  // Klient zanonimizowany — nadal liczymy wizytę (decyzja F15: karta
  // zostaje po anonimizacji).
  const updated = await prisma.$transaction(async (tx) => {
    const upd = await tx.appointment.update({
      where: { id },
      data: {
        status: 'COMPLETED',
        completedAt: new Date(),
        completedById: ctx.actorId,
      },
      include: buildAppointmentInclude({ id: ctx.actorId, role: ctx.actorRole }),
    });
    await recordCompletedVisit(tx, {
      clientId: upd.clientId,
      totalPrice: upd.totalPrice,
    });
    return upd;
  });

  await audit({
    userId: ctx.actorId,
    action: 'appointment.complete',
    entity: 'Appointment',
    entityId: String(id),
    ip: ctx.ip,
    metadata: {
      employeeId: current.employeeId,
      ageInDays,
      forced: force,
      overdue: isOverdue,
    },
  });

  return toItem(updated);
}

/**
 * Faza 19 — cofnięcie statusu COMPLETED. Pełny rollback w transakcji:
 *   - status: COMPLETED → CONFIRMED (wizyta była już raz potwierdzona
 *     przez fakt zakończenia, BOOKED byłby regresją),
 *   - czyść completedAt / completedById,
 *   - decrement LoyaltyCard.visitsCount i totalSpent o tę wizytę.
 *
 * RBAC:
 *   - autor (ten kto wcześniej kliknął „Zakończ") w oknie
 *     UNCOMPLETE_WINDOW_HOURS od `completedAt`,
 *   - ADMIN bez limitu czasowego,
 *   - inni — 403.
 *
 * Snapshot zniżki w pozycjach AppointmentService NIE jest modyfikowany —
 * to świadoma decyzja Fazy 15 (snapshot frozen). Tier klienta w przyszłych
 * wizytach przeliczy się automatycznie z aktualnego `visitsCount`.
 */
export async function uncomplete(id: number, ctx: ActorCtx): Promise<AppointmentItem> {
  const current = await prisma.appointment.findUnique({ where: { id } });
  if (!current) throw new NotFoundError('Wizyta nie istnieje.');
  if (current.status !== 'COMPLETED') {
    throw new ConflictError('Tylko zakończona wizyta może być cofnięta.');
  }

  const isAdmin = ctx.actorRole === 'ADMIN';
  const isAuthor =
    current.completedById !== null && current.completedById === ctx.actorId;

  if (!isAdmin && !isAuthor) {
    throw new ForbiddenError(
      'Cofnąć zatwierdzenie może tylko autor (w 24h) lub administrator.',
    );
  }

  // Autor: tylko w oknie UNCOMPLETE_WINDOW_HOURS od completedAt.
  if (!isAdmin && isAuthor) {
    if (!current.completedAt) {
      // Edge-case: COMPLETED bez completedAt — wizyta sprzed F19. Tylko
      // ADMIN może to cofnąć (autor nieznany / okno nieliczalne).
      throw new ForbiddenError(
        'Wizyta sprzed Fazy 19 — cofnąć może tylko administrator.',
      );
    }
    const elapsedMs = Date.now() - current.completedAt.getTime();
    const limitMs = env.UNCOMPLETE_WINDOW_HOURS * 3_600_000;
    if (elapsedMs > limitMs) {
      throw new ConflictError(
        `Minęło ${env.UNCOMPLETE_WINDOW_HOURS}h od zatwierdzenia — cofnąć może już tylko administrator.`,
        {
          code: 'UNCOMPLETE_OUT_OF_WINDOW',
          windowHours: env.UNCOMPLETE_WINDOW_HOURS,
        },
      );
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    const upd = await tx.appointment.update({
      where: { id },
      data: {
        status: 'CONFIRMED',
        completedAt: null,
        completedById: null,
      },
      include: buildAppointmentInclude({ id: ctx.actorId, role: ctx.actorRole }),
    });
    await rollbackCompletedVisit(tx, {
      clientId: upd.clientId,
      totalPrice: upd.totalPrice,
    });
    return upd;
  });

  await audit({
    userId: ctx.actorId,
    action: 'appointment.uncomplete',
    entity: 'Appointment',
    entityId: String(id),
    ip: ctx.ip,
    metadata: {
      employeeId: current.employeeId,
      previousCompletedById: current.completedById,
      previousCompletedAt: current.completedAt?.toISOString() ?? null,
      byAdmin: isAdmin,
    },
  });

  return toItem(updated);
}

/**
 * Faza 19 — lista zaległych wizyt (BOOKED/CONFIRMED z `startAt < now`).
 *
 * Scope per rola (zgodnie z matrycą RBAC):
 *   - EMPLOYEE: tylko własne (parametr `employeeId` ignorowany),
 *   - RECEPTION/ADMIN: wszystkie, opcjonalny filtr po `employeeId`.
 *
 * Sortowanie `startAt asc` — najstarsze na górze (żeby pracownik nie
 * przeoczył kart lojalnościowych z dawnymi wizytami).
 */
export async function listOverdue(
  query: { employeeId?: number },
  viewer: { id: number; role: Role },
): Promise<AppointmentItem[]> {
  const where: Prisma.AppointmentWhereInput = {
    status: { in: ['BOOKED', 'CONFIRMED'] },
    startAt: { lt: new Date() },
  };
  if (viewer.role === 'EMPLOYEE') {
    where.employeeId = viewer.id;
  } else if (query.employeeId !== undefined) {
    where.employeeId = query.employeeId;
  }

  const rows = await prisma.appointment.findMany({
    where,
    include: buildAppointmentInclude(viewer),
    orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
  });
  return rows.map(toItem);
}

/** Faza 19 — lekki licznik dla badge w sidebarze (polling co 60 s). */
export async function countOverdue(viewer: {
  id: number;
  role: Role;
}): Promise<{ count: number }> {
  const where: Prisma.AppointmentWhereInput = {
    status: { in: ['BOOKED', 'CONFIRMED'] },
    startAt: { lt: new Date() },
  };
  if (viewer.role === 'EMPLOYEE') {
    where.employeeId = viewer.id;
  }
  const count = await prisma.appointment.count({ where });
  return { count };
}

export async function markNoShow(id: number, ctx: ActorCtx): Promise<AppointmentItem> {
  const current = await prisma.appointment.findUnique({ where: { id } });
  if (!current) throw new NotFoundError('Wizyta nie istnieje.');
  if (current.status === 'NO_SHOW') {
    throw new ConflictError('Wizyta jest już oznaczona jako nieobecność.');
  }
  if (current.status === 'CANCELLED' || current.status === 'COMPLETED') {
    throw new ConflictError('Nie można oznaczyć wizyty w stanie terminalnym.');
  }
  if (ctx.actorRole === 'EMPLOYEE' && current.employeeId !== ctx.actorId) {
    throw new ForbiddenError('Pracownik może oznaczyć no-show tylko na własnych wizytach.');
  }

  const updated = await prisma.appointment.update({
    where: { id },
    data: { status: 'NO_SHOW' },
    include: buildAppointmentInclude({ id: ctx.actorId, role: ctx.actorRole }),
  });

  await audit({
    userId: ctx.actorId,
    action: 'appointment.no_show',
    entity: 'Appointment',
    entityId: String(id),
    ip: ctx.ip,
    metadata: { employeeId: current.employeeId },
  });

  return toItem(updated);
}

// Eksportowane do testów / przyszłych modułów (Faza 9 publiczny portal).
export { computeWorkWindows, findOverlapping, timeOfDayLocal };
