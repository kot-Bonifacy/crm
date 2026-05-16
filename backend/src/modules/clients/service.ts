import { Prisma } from '@prisma/client';
import {
  AppointmentStatusSchema,
  LocaleSchema,
  NoteVisibilitySchema,
  normalizeSearch,
  type ClientCreateRequest,
  type ClientDetail,
  type ClientExport,
  type ClientHistoryItem,
  type ClientHistoryQuery,
  type ClientHistoryResponse,
  type ClientListItem,
  type ClientListQuery,
  type ClientListResponse,
  type ClientUpdateRequest,
  type NoteItem,
  type Role,
} from '@crm/shared';
import { prisma } from '../../infra/prisma.js';
import { audit } from '../../utils/audit.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';
import { normalizePhoneE164 } from '../../utils/phone.js';
import { buildClientSearchKey } from '../../utils/searchKey.js';
import { noteVisibilityFilter } from '../notes/service.js';
import {
  mainNoteVisibilityFilter,
  toMainNote,
  toMainNotePreview,
  type ClientMainNoteRow,
} from '../clientNotes/service.js';

type ActorCtx = {
  actorId: number;
  actorRole: Role;
  ip: string | null;
};

type ClientRow = {
  id: number;
  firstName: string;
  lastName: string | null;
  phone: string;
  email: string | null;
  marketingConsent: boolean;
  rodoConsent: boolean;
  rodoConsentAt: Date | null;
  locale: string;
  anonymizedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

function toListItem(
  c: ClientRow,
  appointmentsCount: number,
  mainNote: ClientMainNoteRow | null,
): ClientListItem {
  return {
    id: c.id,
    firstName: c.firstName,
    lastName: c.lastName,
    phone: c.phone,
    email: c.email,
    marketingConsent: c.marketingConsent,
    rodoConsent: c.rodoConsent,
    locale: LocaleSchema.parse(c.locale),
    anonymizedAt: c.anonymizedAt?.toISOString() ?? null,
    appointmentsCount,
    mainNote: mainNote ? toMainNotePreview(mainNote) : null,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

function toDetail(c: ClientRow, mainNote: ClientMainNoteRow | null): ClientDetail {
  return {
    id: c.id,
    firstName: c.firstName,
    lastName: c.lastName,
    phone: c.phone,
    email: c.email,
    marketingConsent: c.marketingConsent,
    rodoConsent: c.rodoConsent,
    rodoConsentAt: c.rodoConsentAt?.toISOString() ?? null,
    locale: LocaleSchema.parse(c.locale),
    anonymizedAt: c.anonymizedAt?.toISOString() ?? null,
    mainNote: mainNote ? toMainNote(mainNote) : null,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

const MAIN_NOTE_INCLUDE = {
  author: { select: { id: true, firstName: true, lastName: true } },
  lastEditedBy: { select: { id: true, firstName: true, lastName: true } },
} as const;

export async function list(
  query: ClientListQuery,
  viewer: { id: number; role: Role },
): Promise<ClientListResponse> {
  const where: Prisma.ClientWhereInput = {};

  if (query.includeAnonymized !== 'true') {
    where.anonymizedAt = null;
  }

  if (query.search) {
    const s = query.search;
    // Tekst (firstName/lastName/email) idzie po znormalizowanej kolumnie
    // searchKey — to obsługuje case-insensitive nawet dla polskich
    // diakrytyków ("wojcik" znajdzie "Wójcik", "luk" znajdzie "Łukasz").
    const textNeedle = normalizeSearch(s);
    // Telefon — cyfry i opcjonalny "+", po surowej kolumnie phone (E.164).
    const phoneNeedle = s.replace(/[^\d+]/g, '');
    const orClauses: Prisma.ClientWhereInput[] = [];
    if (textNeedle) orClauses.push({ searchKey: { contains: textNeedle } });
    if (phoneNeedle) orClauses.push({ phone: { contains: phoneNeedle } });
    if (orClauses.length > 0) where.OR = orClauses;
  }

  // Faza 18: dołączamy mainNote filtrując wg widoczności dla viewera.
  // Notatki niedostępne dla viewera nie są pobierane (na poziomie SQL).
  const mainNoteFilter = mainNoteVisibilityFilter(viewer);

  const [total, rows] = await prisma.$transaction([
    prisma.client.count({ where }),
    prisma.client.findMany({
      where,
      include: {
        _count: { select: { appointments: true } },
        mainNote: {
          where: mainNoteFilter ?? undefined,
          include: MAIN_NOTE_INCLUDE,
        },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);

  return {
    items: rows.map((r) => toListItem(r, r._count.appointments, r.mainNote)),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function get(
  id: number,
  viewer: { id: number; role: Role },
): Promise<ClientDetail> {
  const mainNoteFilter = mainNoteVisibilityFilter(viewer);
  const row = await prisma.client.findUnique({
    where: { id },
    include: {
      mainNote: {
        where: mainNoteFilter ?? undefined,
        include: MAIN_NOTE_INCLUDE,
      },
    },
  });
  if (!row) throw new NotFoundError('Klient nie istnieje.');
  return toDetail(row, row.mainNote);
}

export async function create(input: ClientCreateRequest, ctx: ActorCtx): Promise<ClientDetail> {
  const phone = normalizePhoneE164(input.phone);

  const dup = await prisma.client.findUnique({ where: { phone } });
  if (dup) {
    throw new ConflictError('Klient z tym numerem telefonu już istnieje.', { clientId: dup.id });
  }

  const now = new Date();
  const row = await prisma.client.create({
    data: {
      firstName: input.firstName,
      lastName: input.lastName ?? null,
      phone,
      email: input.email ?? null,
      marketingConsent: input.marketingConsent ?? false,
      rodoConsent: input.rodoConsent ?? false,
      rodoConsentAt: input.rodoConsent ? now : null,
      // Default PL — schema bazy ma to też jako default, ale dla jasności
      // i symetrii ze Schema zod (locale.optional() bez .default()).
      locale: input.locale ?? 'PL',
      searchKey: buildClientSearchKey({
        firstName: input.firstName,
        lastName: input.lastName,
        email: input.email,
      }),
    },
  });

  await audit({
    userId: ctx.actorId,
    action: 'client.create',
    entity: 'Client',
    entityId: String(row.id),
    ip: ctx.ip,
    metadata: { phone: row.phone, hasEmail: row.email !== null, rodo: row.rodoConsent },
  });

  // Świeży klient — notatki głównej jeszcze nie ma.
  return toDetail(row, null);
}

export async function update(
  id: number,
  input: ClientUpdateRequest,
  ctx: ActorCtx,
): Promise<ClientDetail> {
  const current = await prisma.client.findUnique({ where: { id } });
  if (!current) throw new NotFoundError('Klient nie istnieje.');
  if (current.anonymizedAt) {
    throw new ConflictError('Nie można edytować zanonimizowanego klienta.');
  }

  const data: Prisma.ClientUpdateInput = {};
  if (input.firstName !== undefined) data.firstName = input.firstName;
  if (input.lastName !== undefined) data.lastName = input.lastName ?? null;
  if (input.email !== undefined) data.email = input.email ?? null;
  if (input.marketingConsent !== undefined) data.marketingConsent = input.marketingConsent;
  if (input.locale !== undefined) data.locale = input.locale;

  if (input.phone !== undefined) {
    const newPhone = normalizePhoneE164(input.phone);
    if (newPhone !== current.phone) {
      const dup = await prisma.client.findFirst({
        where: { phone: newPhone, NOT: { id } },
      });
      if (dup) {
        throw new ConflictError('Klient z tym numerem telefonu już istnieje.', {
          clientId: dup.id,
        });
      }
      data.phone = newPhone;
    }
  }

  if (input.rodoConsent !== undefined) {
    data.rodoConsent = input.rodoConsent;
    if (input.rodoConsent && !current.rodoConsent) {
      data.rodoConsentAt = new Date();
    } else if (!input.rodoConsent) {
      data.rodoConsentAt = null;
    }
  }

  // Przelicz searchKey tylko gdy zmieniło się któreś z pól wchodzących w skład.
  if (
    input.firstName !== undefined ||
    input.lastName !== undefined ||
    input.email !== undefined
  ) {
    data.searchKey = buildClientSearchKey({
      firstName: input.firstName ?? current.firstName,
      lastName: input.lastName !== undefined ? input.lastName : current.lastName,
      email: input.email !== undefined ? input.email : current.email,
    });
  }

  const row = await prisma.client.update({
    where: { id },
    data,
    include: {
      mainNote: {
        where: mainNoteVisibilityFilter({ id: ctx.actorId, role: ctx.actorRole }) ?? undefined,
        include: MAIN_NOTE_INCLUDE,
      },
    },
  });

  await audit({
    userId: ctx.actorId,
    action: 'client.update',
    entity: 'Client',
    entityId: String(id),
    ip: ctx.ip,
    metadata: { fields: Object.keys(data) },
  });

  return toDetail(row, row.mainNote);
}

/**
 * RODO — prawo do bycia zapomnianym (art. 17). Anonimizujemy dane osobowe,
 * zachowując rekord (oraz powiązane wizyty) na potrzeby księgowości / prowizji.
 * Faza 18: główna notatka klienta zawiera dane osobowe (preferencje, alergie,
 * historie) — kasujemy ją razem z anonimizacją.
 */
export async function anonymize(id: number, ctx: ActorCtx): Promise<ClientDetail> {
  const current = await prisma.client.findUnique({ where: { id } });
  if (!current) throw new NotFoundError('Klient nie istnieje.');
  if (current.anonymizedAt) {
    // Idempotentne — nic do roboty, ale wciąż musimy zwrócić DTO z aktualnym
    // (już pustym) mainNote.
    return get(id, { id: ctx.actorId, role: ctx.actorRole });
  }

  const now = new Date();
  const row = await prisma.$transaction(async (tx) => {
    // Notatka główna zawiera dane osobowe → RODO wymaga usunięcia.
    await tx.clientMainNote.deleteMany({ where: { clientId: id } });
    return tx.client.update({
      where: { id },
      data: {
        firstName: 'ANONIM',
        lastName: null,
        // phone musi pozostać unikalny — generujemy placeholder.
        phone: `ANON_${id}_${now.getTime()}`,
        email: null,
        marketingConsent: false,
        // rodoConsent pozostaje (był zebrany), rodoConsentAt też dla historii.
        anonymizedAt: now,
        searchKey: 'anonim',
      },
    });
  });

  await audit({
    userId: ctx.actorId,
    action: 'client.anonymize',
    entity: 'Client',
    entityId: String(id),
    ip: ctx.ip,
  });

  return toDetail(row, null);
}

/**
 * GET /clients/:id/history — historia wizyt klienta z notatkami widocznymi
 * dla viewera (matryca RBAC F8: ADMIN widzi wszystkie, RECEPTION/EMPLOYEE
 * tylko swoje + cudze TEAM).
 *
 * Filtr `search`:
 *   - bez search → zwraca wszystkie wizyty klienta (notatki dołączamy zgodnie
 *     z visibility, mogą być pustą tablicą).
 *   - z search → tylko te wizyty, w których przynajmniej jedna **widoczna dla
 *     viewera** notatka zawiera frazę (case-insensitive jak SQLite LIKE).
 *
 * Wizyty sortujemy po `startAt DESC` (najnowsze na górze) — tak ogląda się
 * historię klienta naturalnie.
 */
export async function getHistory(
  clientId: number,
  query: ClientHistoryQuery,
  viewer: { id: number; role: Role },
): Promise<ClientHistoryResponse> {
  const client = await prisma.client.findUnique({ where: { id: clientId } });
  if (!client) throw new NotFoundError('Klient nie istnieje.');

  const visFilter = noteVisibilityFilter(viewer);

  const where: Prisma.AppointmentWhereInput = { clientId };

  if (query.search && query.search.length > 0) {
    // Wizyta musi mieć notatkę spełniającą filtr widoczności i pasującą
    // do searcha. SQLite `contains` jest case-insensitive dla ASCII; dla
    // polskich diakrytyków (np. "włosy") nadal może chybiać — to akceptujemy
    // w MVP (notatki mają być pisane przez staff i wyszukiwarka jest pomocna,
    // nie krytyczna).
    const noteWhere: Prisma.NoteWhereInput = {
      body: { contains: query.search },
    };
    if (visFilter) {
      noteWhere.AND = [visFilter];
    }
    where.notes = { some: noteWhere };
  }

  const [total, rows] = await prisma.$transaction([
    prisma.appointment.count({ where }),
    prisma.appointment.findMany({
      where,
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, color: true } },
        services: {
          include: { service: { select: { name: true } } },
          orderBy: { order: 'asc' },
        },
        notes: {
          where: visFilter ?? undefined,
          include: { author: { select: { id: true, firstName: true, lastName: true } } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      },
      orderBy: [{ startAt: 'desc' }, { id: 'desc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);

  const items: ClientHistoryItem[] = rows.map((a) => ({
    id: a.id,
    startAt: a.startAt.toISOString(),
    endAt: a.endAt.toISOString(),
    status: AppointmentStatusSchema.parse(a.status),
    totalPrice: a.totalPrice.toFixed(2),
    totalDuration: a.totalDuration,
    employee: {
      id: a.employee.id,
      firstName: a.employee.firstName,
      lastName: a.employee.lastName,
      color: a.employee.color,
    },
    services: a.services.map((s) => ({
      id: s.id,
      name: s.service.name,
      durationMinutes: s.durationMinutes,
      price: s.price.toFixed(2),
    })),
    notes: a.notes.map<NoteItem>((n) => ({
      id: n.id,
      appointmentId: n.appointmentId,
      authorId: n.authorId,
      author: {
        id: n.author.id,
        firstName: n.author.firstName,
        lastName: n.author.lastName,
      },
      body: n.body,
      visibility: NoteVisibilitySchema.parse(n.visibility),
      createdAt: n.createdAt.toISOString(),
      updatedAt: n.updatedAt.toISOString(),
    })),
  }));

  return { items, total, page: query.page, pageSize: query.pageSize };
}

/** RODO — prawo do przenoszenia danych (art. 20). Zwraca dane klienta + wizyty. */
export async function exportData(id: number, ctx: ActorCtx): Promise<ClientExport> {
  const row = await prisma.client.findUnique({
    where: { id },
    include: {
      mainNote: { include: MAIN_NOTE_INCLUDE },
      appointments: {
        include: {
          services: { include: { service: { select: { name: true } } } },
        },
        orderBy: { startAt: 'desc' },
      },
    },
  });
  if (!row) throw new NotFoundError('Klient nie istnieje.');

  await audit({
    userId: ctx.actorId,
    action: 'client.export',
    entity: 'Client',
    entityId: String(id),
    ip: ctx.ip,
  });

  return {
    // Eksport robi wyłącznie ADMIN (RBAC routes.ts) — widzi pełną notatkę.
    client: toDetail(row, row.mainNote),
    appointments: row.appointments.map((a) => ({
      id: a.id,
      startAt: a.startAt.toISOString(),
      endAt: a.endAt.toISOString(),
      status: AppointmentStatusSchema.parse(a.status),
      employeeId: a.employeeId,
      totalPrice: a.totalPrice.toFixed(2),
      services: a.services.map((s) => ({
        name: s.service.name,
        durationMinutes: s.durationMinutes,
        price: s.price.toFixed(2),
      })),
    })),
    exportedAt: new Date().toISOString(),
  };
}
