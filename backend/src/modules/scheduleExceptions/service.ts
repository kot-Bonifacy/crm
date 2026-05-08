import { Prisma } from '@prisma/client';
import {
  ExceptionTypeSchema,
  type ConflictingAppointment,
  type Role,
  type ScheduleExceptionCreate,
  type ScheduleExceptionItem,
  type ScheduleExceptionListQuery,
} from '@crm/shared';
import { prisma } from '../../infra/prisma.js';
import { audit } from '../../utils/audit.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';
import {
  combineDateAndTime,
  dateOnlyISO,
  nextDayISO,
  parseDateOnly,
} from '../../utils/time.js';

type ActorCtx = {
  actorId: number;
  actorRole: Role;
  ip: string | null;
};

type ExceptionRow = {
  id: number;
  userId: number;
  date: Date;
  type: string;
  startTime: string | null;
  endTime: string | null;
  reason: string | null;
};

function toItem(r: ExceptionRow): ScheduleExceptionItem {
  return {
    id: r.id,
    userId: r.userId,
    date: dateOnlyISO(r.date),
    type: ExceptionTypeSchema.parse(r.type),
    startTime: r.startTime,
    endTime: r.endTime,
    reason: r.reason,
  };
}

export async function list(
  query: ScheduleExceptionListQuery,
  viewer: { id: number; role: Role },
): Promise<ScheduleExceptionItem[]> {
  const where: Prisma.ScheduleExceptionWhereInput = {};

  // EMPLOYEE widzi wyłącznie własne wyjątki — nadpisujemy filtr nawet jeśli
  // próbował podać `userId` innego pracownika.
  if (viewer.role === 'EMPLOYEE') {
    where.userId = viewer.id;
  } else if (query.userId !== undefined) {
    where.userId = query.userId;
  }

  if (query.from || query.to) {
    where.date = {};
    if (query.from) (where.date as Prisma.DateTimeFilter).gte = parseDateOnly(query.from);
    if (query.to) (where.date as Prisma.DateTimeFilter).lte = parseDateOnly(query.to);
  }

  const rows = await prisma.scheduleException.findMany({
    where,
    orderBy: [{ date: 'asc' }, { id: 'asc' }],
  });
  return rows.map(toItem);
}

/**
 * Walidacja kolizji: szuka wizyt pracownika w danym dniu, których status to
 * BOOKED lub CONFIRMED. Inne (CANCELLED, COMPLETED, NO_SHOW) nie blokują —
 * COMPLETED to przeszłość (nie ma sensu blokować urlopu w przyszłości
 * z powodu odbytej wizyty), CANCELLED odpada z definicji.
 *
 * Aktywne dla VACATION / SICK_LEAVE / TIME_OFF (pracownik niedostępny w ogóle)
 * oraz REPLACE (wizyta musi się zmieścić w nowym oknie). Dla EXTRA_DAY nie ma
 * sensu blokować — dodajemy okno pracy, którego wcześniej nie było.
 */
async function findCollidingAppointments(
  userId: number,
  iso: string,
  type: ScheduleExceptionCreate['type'],
  startTime?: string,
  endTime?: string,
): Promise<ConflictingAppointment[]> {
  if (type === 'EXTRA_DAY') return [];

  // Granice dnia kalendarzowego w strefie procesu (Warsaw).
  const dayStart = combineDateAndTime(iso, '00:00');
  const dayEnd = combineDateAndTime(nextDayISO(iso), '00:00');

  const apps = await prisma.appointment.findMany({
    where: {
      employeeId: userId,
      status: { in: ['BOOKED', 'CONFIRMED'] },
      startAt: { gte: dayStart, lt: dayEnd },
    },
    include: { client: { select: { firstName: true, lastName: true } } },
    orderBy: { startAt: 'asc' },
  });

  if (apps.length === 0) return [];

  // VACATION / SICK_LEAVE / TIME_OFF — każda wizyta w tym dniu koliduje.
  if (type !== 'REPLACE') {
    return apps.map((a) => ({
      id: a.id,
      startAt: a.startAt.toISOString(),
      endAt: a.endAt.toISOString(),
      status: a.status as ConflictingAppointment['status'],
      clientName: `${a.client.firstName}${a.client.lastName ? ` ${a.client.lastName}` : ''}`,
    }));
  }

  // REPLACE — wizyta koliduje, jeśli nie mieści się w nowym oknie.
  if (!startTime || !endTime) return [];
  const winStart = combineDateAndTime(iso, startTime);
  const winEnd = combineDateAndTime(iso, endTime);

  return apps
    .filter((a) => a.startAt < winStart || a.endAt > winEnd)
    .map((a) => ({
      id: a.id,
      startAt: a.startAt.toISOString(),
      endAt: a.endAt.toISOString(),
      status: a.status as ConflictingAppointment['status'],
      clientName: `${a.client.firstName}${a.client.lastName ? ` ${a.client.lastName}` : ''}`,
    }));
}

export async function create(
  input: ScheduleExceptionCreate,
  ctx: ActorCtx,
): Promise<ScheduleExceptionItem> {
  const user = await prisma.user.findUnique({ where: { id: input.userId } });
  if (!user) throw new NotFoundError('Pracownik nie istnieje.');

  const date = parseDateOnly(input.date);

  // Twardy blok kolizji z wizytami BOOKED/CONFIRMED.
  const collisions = await findCollidingAppointments(
    input.userId,
    input.date,
    input.type,
    input.startTime,
    input.endTime,
  );
  if (collisions.length > 0) {
    throw new ConflictError(
      'W tym dniu pracownik ma zaplanowane wizyty. Najpierw przełóż lub anuluj wizyty.',
      { appointments: collisions },
    );
  }

  // Duplikat: dwa identyczne wyjątki (ten sam dzień + ten sam typ) byłyby
  // mylące. VACATION x2 na ten sam dzień blokujemy; REPLACE x2 też (drugi
  // by zastąpił pierwszy w niejasny sposób).
  const dup = await prisma.scheduleException.findFirst({
    where: { userId: input.userId, date, type: input.type },
  });
  if (dup) {
    throw new ConflictError('Wyjątek tego typu na ten dzień już istnieje.', {
      exceptionId: dup.id,
    });
  }

  const row = await prisma.scheduleException.create({
    data: {
      userId: input.userId,
      date,
      type: input.type,
      startTime: input.startTime ?? null,
      endTime: input.endTime ?? null,
      reason: input.reason ?? null,
    },
  });

  await audit({
    userId: ctx.actorId,
    action: 'schedule_exception.create',
    entity: 'ScheduleException',
    entityId: String(row.id),
    ip: ctx.ip,
    metadata: { userId: input.userId, type: input.type, date: input.date },
  });

  return toItem(row);
}

export async function remove(id: number, ctx: ActorCtx): Promise<void> {
  const row = await prisma.scheduleException.findUnique({ where: { id } });
  if (!row) throw new NotFoundError('Wyjątek nie istnieje.');

  await prisma.scheduleException.delete({ where: { id } });

  await audit({
    userId: ctx.actorId,
    action: 'schedule_exception.delete',
    entity: 'ScheduleException',
    entityId: String(id),
    ip: ctx.ip,
    metadata: { userId: row.userId, type: row.type, date: dateOnlyISO(row.date) },
  });
}
