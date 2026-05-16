import { Prisma } from '@prisma/client';
import {
  CLIENT_MAIN_NOTE_PREVIEW_LENGTH,
  NoteVisibilitySchema,
  type ClientMainNote,
  type ClientMainNoteUpsertRequest,
  type ClientMainNotePreview,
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
  lastEditedBy: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.ClientMainNoteInclude;

export type ClientMainNoteRow = Prisma.ClientMainNoteGetPayload<{ include: typeof NOTE_INCLUDE }>;

/**
 * Czy viewer ma prawo zobaczyć notatkę. Reguły zgodne z Faza 8 (matryca
 * notatek wizyt):
 *   - ADMIN — widzi zawsze.
 *   - visibility=TEAM — widzi każdy zalogowany.
 *   - visibility=EMPLOYEE — widzi tylko autor.
 *
 * UWAGA: edycja używa szerszej reguły (TEAM = każdy edytuje), ale czytanie
 * jest takie samo — jeśli ktoś nie widzi, to też nie edytuje.
 */
export function canViewerSeeMainNote(
  note: { authorId: number; visibility: string },
  viewer: { id: number; role: Role },
): boolean {
  if (viewer.role === 'ADMIN') return true;
  if (note.visibility === 'TEAM') return true;
  return note.authorId === viewer.id;
}

/**
 * Filtr Prismy dla relacji `client.mainNote` w GET listy klientów / wizyt.
 * Zwraca tylko te notatki, które viewer ma prawo zobaczyć — dzięki temu
 * preview w listach jest "samosanitujący się" bez dodatkowej logiki w
 * appendach.
 *
 * NULL dla ADMINA = brak filtra (widzi wszystkie).
 */
export function mainNoteVisibilityFilter(viewer: {
  id: number;
  role: Role;
}): Prisma.ClientMainNoteWhereInput | null {
  if (viewer.role === 'ADMIN') return null;
  return {
    OR: [{ authorId: viewer.id }, { visibility: 'TEAM' }],
  };
}

export function toMainNote(r: ClientMainNoteRow): ClientMainNote {
  return {
    id: r.id,
    clientId: r.clientId,
    body: r.body,
    visibility: NoteVisibilitySchema.parse(r.visibility),
    author: {
      id: r.author.id,
      firstName: r.author.firstName,
      lastName: r.author.lastName,
    },
    lastEditedBy: {
      id: r.lastEditedBy.id,
      firstName: r.lastEditedBy.firstName,
      lastName: r.lastEditedBy.lastName,
    },
    lastEditedAt: r.lastEditedAt.toISOString(),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

/**
 * Skraca treść do długości preview po słowie jeśli możliwe, inaczej hard cut.
 * Backend zwraca podgląd BEZ dopisanego "…" — UI sam dorzuca przy
 * `hasMore=true`. Trzymamy nowych linii w treści — UI/CSS może je
 * znormalizować na spacje przy renderowaniu w jednej linii.
 */
function truncateBody(body: string): { preview: string; hasMore: boolean } {
  const max = CLIENT_MAIN_NOTE_PREVIEW_LENGTH;
  if (body.length <= max) return { preview: body, hasMore: false };
  // Przycinamy do max, potem cofamy do ostatniej spacji jeśli rozsądnie blisko.
  const hardCut = body.slice(0, max);
  const lastSpace = hardCut.lastIndexOf(' ');
  if (lastSpace > max - 20) {
    return { preview: hardCut.slice(0, lastSpace), hasMore: true };
  }
  return { preview: hardCut, hasMore: true };
}

export function toMainNotePreview(r: ClientMainNoteRow): ClientMainNotePreview {
  const { preview, hasMore } = truncateBody(r.body);
  return {
    bodyPreview: preview,
    hasMore,
    visibility: NoteVisibilitySchema.parse(r.visibility),
    lastEditedBy: {
      id: r.lastEditedBy.id,
      firstName: r.lastEditedBy.firstName,
      lastName: r.lastEditedBy.lastName,
    },
    lastEditedAt: r.lastEditedAt.toISOString(),
  };
}

async function loadClientOrThrow(clientId: number): Promise<{ id: number; anonymizedAt: Date | null }> {
  const c = await prisma.client.findUnique({
    where: { id: clientId },
    select: { id: true, anonymizedAt: true },
  });
  if (!c) throw new NotFoundError('Klient nie istnieje.');
  return c;
}

/**
 * GET /api/clients/:id/main-note — zwraca pełną notatkę jeśli viewer ją widzi,
 * inaczej null (na poziomie API: 200 + null, nie 404 — żeby UI mogło łatwo
 * pokazać "dodaj notatkę"). Wyjątek 404 tylko dla nieistniejącego klienta.
 */
export async function getForClient(
  clientId: number,
  viewer: { id: number; role: Role },
): Promise<ClientMainNote | null> {
  await loadClientOrThrow(clientId);
  const note = await prisma.clientMainNote.findUnique({
    where: { clientId },
    include: NOTE_INCLUDE,
  });
  if (!note) return null;
  if (!canViewerSeeMainNote(note, viewer)) return null;
  return toMainNote(note);
}

/**
 * PUT /api/clients/:id/main-note — upsert.
 *
 * Reguły RBAC (decyzja Fazy 18):
 *   - notatka nie istnieje → każdy zalogowany może utworzyć
 *     (`author = lastEditedBy = actor`, default visibility = TEAM gdy nie podano);
 *   - notatka istnieje → edytować może ten, kto ją widzi
 *     (visibility=TEAM → każdy; visibility=EMPLOYEE → autor + ADMIN);
 *   - przy edycji `author` NIE zmienia się; `lastEditedBy` i `lastEditedAt`
 *     ustawiamy zawsze na actora (bez sprawdzania czy faktycznie coś się
 *     zmieniło — `updatedAt` z @updatedAt też się aktualizuje).
 *
 * Klient zanonimizowany — blokujemy edycję (jak `client.update`).
 */
export async function upsertForClient(
  clientId: number,
  input: ClientMainNoteUpsertRequest,
  ctx: ActorCtx,
): Promise<ClientMainNote> {
  const client = await loadClientOrThrow(clientId);
  if (client.anonymizedAt) {
    throw new ForbiddenError('Nie można edytować notatki zanonimizowanego klienta.');
  }

  const existing = await prisma.clientMainNote.findUnique({
    where: { clientId },
    include: NOTE_INCLUDE,
  });

  const viewer = { id: ctx.actorId, role: ctx.actorRole };

  if (existing) {
    if (!canViewerSeeMainNote(existing, viewer)) {
      throw new ForbiddenError(
        'Notatka jest prywatna (widoczna tylko dla autora i administratora).',
      );
    }
    const now = new Date();
    const updated = await prisma.clientMainNote.update({
      where: { clientId },
      data: {
        body: input.body,
        visibility: input.visibility ?? existing.visibility,
        lastEditedById: ctx.actorId,
        lastEditedAt: now,
      },
      include: NOTE_INCLUDE,
    });

    await audit({
      userId: ctx.actorId,
      action: 'clientMainNote.update',
      entity: 'ClientMainNote',
      entityId: String(updated.id),
      ip: ctx.ip,
      metadata: {
        clientId,
        visibilityChanged:
          input.visibility !== undefined && input.visibility !== existing.visibility,
        visibility: updated.visibility,
      },
    });

    return toMainNote(updated);
  }

  // Nowa notatka — autor i lastEditedBy = actor. Domyślnie TEAM (decyzja:
  // standardowy use-case to widoczna dla wszystkich).
  const created = await prisma.clientMainNote.create({
    data: {
      clientId,
      body: input.body,
      visibility: input.visibility ?? 'TEAM',
      authorId: ctx.actorId,
      lastEditedById: ctx.actorId,
      lastEditedAt: new Date(),
    },
    include: NOTE_INCLUDE,
  });

  await audit({
    userId: ctx.actorId,
    action: 'clientMainNote.create',
    entity: 'ClientMainNote',
    entityId: String(created.id),
    ip: ctx.ip,
    metadata: { clientId, visibility: created.visibility },
  });

  return toMainNote(created);
}

/**
 * DELETE /api/clients/:id/main-note — usuwa notatkę.
 *
 * RBAC: autor + ADMIN (jak w notatkach wizyt — kasowanie ma większy ciężar
 * niż edycja, więc nawet w widoczności TEAM nie pozwalamy losowemu
 * członkowi zespołu skasować cudzej notatki).
 *
 * Brak notatki → 404. Brak klienta → 404 (loadClientOrThrow).
 */
export async function deleteForClient(clientId: number, ctx: ActorCtx): Promise<void> {
  await loadClientOrThrow(clientId);
  const existing = await prisma.clientMainNote.findUnique({ where: { clientId } });
  if (!existing) throw new NotFoundError('Notatka główna klienta nie istnieje.');

  if (ctx.actorRole !== 'ADMIN' && existing.authorId !== ctx.actorId) {
    throw new ForbiddenError('Usunąć notatkę może wyłącznie autor lub administrator.');
  }

  await prisma.clientMainNote.delete({ where: { clientId } });

  await audit({
    userId: ctx.actorId,
    action: 'clientMainNote.delete',
    entity: 'ClientMainNote',
    entityId: String(existing.id),
    ip: ctx.ip,
    metadata: { clientId },
  });
}
