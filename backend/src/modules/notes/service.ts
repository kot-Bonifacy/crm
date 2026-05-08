import { Prisma } from '@prisma/client';
import {
  NoteVisibilitySchema,
  type NoteCreateRequest,
  type NoteItem,
  type NoteUpdateRequest,
  type Role,
} from '@crm/shared';
import { prisma } from '../../infra/prisma.js';
import { audit } from '../../utils/audit.js';
import { ForbiddenError, NotFoundError } from '../../utils/errors.js';

type ActorCtx = {
  actorId: number;
  actorRole: Role;
  ip: string | null;
};

const NOTE_INCLUDE = {
  author: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.NoteInclude;

type NoteRowFull = Prisma.NoteGetPayload<{ include: typeof NOTE_INCLUDE }>;

function toItem(r: NoteRowFull): NoteItem {
  return {
    id: r.id,
    appointmentId: r.appointmentId,
    authorId: r.authorId,
    author: {
      id: r.author.id,
      firstName: r.author.firstName,
      lastName: r.author.lastName,
    },
    body: r.body,
    visibility: NoteVisibilitySchema.parse(r.visibility),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

/**
 * Zwraca filtr Prismy odpowiadający widoczności notatek dla zalogowanego
 * użytkownika.
 *
 * Matryca RBAC (sekcja 6 CLAUDE.md, F8):
 *   - ADMIN — widzi wszystkie notatki bez ograniczeń.
 *   - RECEPTION / EMPLOYEE — widzi:
 *       * wszystkie własnego autorstwa (również EMPLOYEE),
 *       * cudze tylko jeśli `visibility = TEAM`.
 *
 * Notatka cudza o visibility=EMPLOYEE pozostaje prywatna autora — nawet
 * recepcja jej nie widzi.
 */
function visibilityFilter(actor: { id: number; role: Role }): Prisma.NoteWhereInput | null {
  if (actor.role === 'ADMIN') return null;
  return {
    OR: [{ authorId: actor.id }, { visibility: 'TEAM' }],
  };
}

export function noteVisibilityFilter(actor: { id: number; role: Role }): Prisma.NoteWhereInput | null {
  return visibilityFilter(actor);
}

/**
 * Ładuje wizytę i sprawdza, czy viewer ma w ogóle prawo jej dotykać
 * (EMPLOYEE wyłącznie własne wizyty — RBAC F7).
 */
async function loadAppointmentForViewer(
  appointmentId: number,
  actor: { id: number; role: Role },
): Promise<{ id: number; employeeId: number; clientId: number }> {
  const apt = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    select: { id: true, employeeId: true, clientId: true },
  });
  if (!apt) throw new NotFoundError('Wizyta nie istnieje.');
  if (actor.role === 'EMPLOYEE' && apt.employeeId !== actor.id) {
    throw new ForbiddenError('Pracownik widzi tylko własne wizyty.');
  }
  return apt;
}

export async function listForAppointment(
  appointmentId: number,
  actor: { id: number; role: Role },
): Promise<NoteItem[]> {
  await loadAppointmentForViewer(appointmentId, actor);

  const where: Prisma.NoteWhereInput = { appointmentId };
  const visFilter = visibilityFilter(actor);
  if (visFilter) {
    where.AND = [visFilter];
  }

  const rows = await prisma.note.findMany({
    where,
    include: NOTE_INCLUDE,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return rows.map(toItem);
}

export async function create(
  appointmentId: number,
  input: NoteCreateRequest,
  ctx: ActorCtx,
): Promise<NoteItem> {
  await loadAppointmentForViewer(appointmentId, { id: ctx.actorId, role: ctx.actorRole });

  // `visibility` z zod ma `.default('EMPLOYEE')`, więc na input zawsze coś jest;
  // ale na typie po `z.infer` pojawia się `'EMPLOYEE' | 'TEAM' | undefined`
  // (z optional()). Bezpieczny fallback.
  const visibility = input.visibility ?? 'EMPLOYEE';

  const created = await prisma.note.create({
    data: {
      appointmentId,
      authorId: ctx.actorId,
      body: input.body,
      visibility,
    },
    include: NOTE_INCLUDE,
  });

  await audit({
    userId: ctx.actorId,
    action: 'note.create',
    entity: 'Note',
    entityId: String(created.id),
    ip: ctx.ip,
    metadata: { appointmentId, visibility },
  });

  return toItem(created);
}

export async function update(
  id: number,
  input: NoteUpdateRequest,
  ctx: ActorCtx,
): Promise<NoteItem> {
  const current = await prisma.note.findUnique({ where: { id } });
  if (!current) throw new NotFoundError('Notatka nie istnieje.');

  // Edycja: autor zawsze + ADMIN zawsze (decyzja Fazy 8, bez okna czasowego).
  if (ctx.actorRole !== 'ADMIN' && current.authorId !== ctx.actorId) {
    throw new ForbiddenError('Edytować notatkę może wyłącznie autor lub administrator.');
  }

  const data: Prisma.NoteUpdateInput = {};
  if (input.body !== undefined) data.body = input.body;
  if (input.visibility !== undefined) data.visibility = input.visibility;

  const updated = await prisma.note.update({
    where: { id },
    data,
    include: NOTE_INCLUDE,
  });

  await audit({
    userId: ctx.actorId,
    action: 'note.update',
    entity: 'Note',
    entityId: String(id),
    ip: ctx.ip,
    metadata: {
      appointmentId: current.appointmentId,
      fields: Object.keys(data),
    },
  });

  return toItem(updated);
}

export async function remove(id: number, ctx: ActorCtx): Promise<void> {
  const current = await prisma.note.findUnique({ where: { id } });
  if (!current) throw new NotFoundError('Notatka nie istnieje.');

  if (ctx.actorRole !== 'ADMIN' && current.authorId !== ctx.actorId) {
    throw new ForbiddenError('Usunąć notatkę może wyłącznie autor lub administrator.');
  }

  await prisma.note.delete({ where: { id } });

  await audit({
    userId: ctx.actorId,
    action: 'note.delete',
    entity: 'Note',
    entityId: String(id),
    ip: ctx.ip,
    metadata: { appointmentId: current.appointmentId },
  });
}
