/**
 * Moduł galerii portfolio pracowników (Faza 16).
 *
 * RBAC (CLAUDE.md sekcja 6):
 *   - GET /api/gallery  — każdy zalogowany (admin/recepcja/pracownik widzą
 *     wszystkie galerie). Galeria nie zawiera danych osobowych.
 *   - POST /api/gallery — pracownik dodaje do WŁASNEJ galerii; admin może
 *     dodawać do dowolnej (parametr `?userId=`). Reception bez dostępu —
 *     wynika z matrycy ("✅ admin / ✅ pracownik własna / ❌ recepcja").
 *   - PATCH /api/gallery/:id — autor (właściciel) zdjęcia + admin.
 *   - DELETE /api/gallery/:id — jw.
 *
 * Limit 20 zdjęć per pracownik (decyzja Fazy 16). Egzekwowany na POST.
 *
 * Storage: pliki przetwarza i zapisuje `infra/storage.ts`. Tu trzymamy
 * tylko logikę walidacji RBAC, limitów i kolejności.
 */

import {
  GALLERY_LIMIT_PER_USER,
  type GalleryItemCreateRequest,
  type GalleryItemDto,
  type GalleryItemUpdateRequest,
  type GalleryListQuery,
  type Role,
} from '@crm/shared';
import type { GalleryItem, Service as PrismaService } from '@prisma/client';
import { prisma } from '../../infra/prisma.js';
import {
  processGalleryImage,
  removeGalleryImage,
} from '../../infra/storage.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../utils/errors.js';
import { audit } from '../../utils/audit.js';

type Actor = { actorId: number; actorRole: Role; ip: string | null };

type ItemWithService = GalleryItem & {
  service: Pick<PrismaService, 'id' | 'name' | 'category'> | null;
};

function toDto(item: ItemWithService): GalleryItemDto {
  return {
    id: item.id,
    userId: item.userId,
    imageUrl: item.imageUrl,
    thumbnailUrl: item.thumbnailUrl,
    caption: item.caption,
    serviceId: item.serviceId,
    service: item.service
      ? { id: item.service.id, name: item.service.name, category: item.service.category }
      : null,
    order: item.order,
    createdAt: item.createdAt.toISOString(),
  };
}

const INCLUDE_SERVICE = {
  service: { select: { id: true, name: true, category: true } },
} as const;

// ---------------------------------------------------------------------
// GET /api/gallery
// ---------------------------------------------------------------------

/**
 * Lista zdjęć z filtrami opcjonalnymi. Bez paginacji — limit 20/usera,
 * przy 4-10 pracownikach to maks ~200 wierszy. Wszystko ładujemy na raz.
 */
export async function listItems(query: GalleryListQuery): Promise<GalleryItemDto[]> {
  const rows = await prisma.galleryItem.findMany({
    where: {
      ...(query.userId !== undefined ? { userId: query.userId } : {}),
      ...(query.serviceId !== undefined ? { serviceId: query.serviceId } : {}),
    },
    include: INCLUDE_SERVICE,
    orderBy: [{ userId: 'asc' }, { order: 'asc' }, { id: 'asc' }],
  });
  return rows.map(toDto);
}

// ---------------------------------------------------------------------
// POST /api/gallery
// ---------------------------------------------------------------------

/**
 * RBAC dla create/modify/delete galerii. Wyciągnięte do helpera, żeby
 * dokładnie ta sama reguła działała w 3 endpointach.
 */
function assertCanManage(
  actorRole: Role,
  actorId: number,
  targetUserId: number,
): void {
  if (actorRole === 'ADMIN') return;
  if (actorRole === 'EMPLOYEE' && actorId === targetUserId) return;
  throw new ForbiddenError(
    'Brak uprawnień — pracownik może zarządzać tylko własną galerią.',
  );
}

export type CreateItemInput = {
  /** ID pracownika docelowego. Pracownik podaje własne (lub omits w controllerze). */
  userId: number;
  body: GalleryItemCreateRequest;
  file: { buffer: Buffer; mimetype: string; size: number };
};

export async function createItem(
  input: CreateItemInput,
  ctx: Actor,
): Promise<GalleryItemDto> {
  assertCanManage(ctx.actorRole, ctx.actorId, input.userId);

  // Pracownik musi istnieć i być aktywny + bookable (galeria ma sens tylko
  // dla osób które wykonują usługi — pojawia się w portalu publicznym).
  const owner = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { id: true, active: true, bookable: true },
  });
  if (!owner) throw new NotFoundError('Pracownik nie istnieje.');
  if (!owner.active) {
    throw new BadRequestError('Nie można dodać zdjęcia nieaktywnemu pracownikowi.');
  }
  if (!owner.bookable) {
    throw new BadRequestError(
      'Galeria dostępna tylko dla pracowników wykonujących usługi (bookable).',
    );
  }

  // serviceId opcjonalny: musi być w specjalizacjach pracownika (sensownie —
  // nie pozwalamy oznaczyć zdjęcia usługą której pracownik nie wykonuje).
  const serviceId = input.body.serviceId ?? null;
  if (serviceId !== null) {
    const link = await prisma.employeeService.findUnique({
      where: {
        userId_serviceId: { userId: input.userId, serviceId },
      },
    });
    if (!link) {
      throw new BadRequestError(
        'Wybrana usługa nie jest w specjalizacjach tego pracownika.',
      );
    }
  }

  // Limit 20 zdjęć / pracownik (decyzja Fazy 16).
  const existing = await prisma.galleryItem.count({ where: { userId: input.userId } });
  if (existing >= GALLERY_LIMIT_PER_USER) {
    throw new ConflictError(
      `Osiągnięto limit ${GALLERY_LIMIT_PER_USER} zdjęć dla tego pracownika. Usuń stare przed dodaniem nowych.`,
    );
  }

  // Generuj plik i thumbnail.
  const processed = await processGalleryImage(input.file.buffer);

  // Order: następny po istniejących.
  const last = await prisma.galleryItem.findFirst({
    where: { userId: input.userId },
    orderBy: { order: 'desc' },
    select: { order: true },
  });
  const nextOrder = (last?.order ?? -1) + 1;

  const created = await prisma.galleryItem.create({
    data: {
      userId: input.userId,
      imageUrl: processed.imageUrl,
      thumbnailUrl: processed.thumbnailUrl,
      caption: input.body.caption ?? null,
      serviceId,
      order: nextOrder,
    },
    include: INCLUDE_SERVICE,
  });

  await audit({
    userId: ctx.actorId,
    action: 'gallery.item.create',
    entity: 'GalleryItem',
    entityId: String(created.id),
    ip: ctx.ip,
    metadata: {
      ownerUserId: input.userId,
      serviceId,
    },
  });

  return toDto(created);
}

// ---------------------------------------------------------------------
// PATCH /api/gallery/:id
// ---------------------------------------------------------------------

export async function updateItem(
  id: number,
  body: GalleryItemUpdateRequest,
  ctx: Actor,
): Promise<GalleryItemDto> {
  const existing = await prisma.galleryItem.findUnique({
    where: { id },
    include: INCLUDE_SERVICE,
  });
  if (!existing) throw new NotFoundError('Zdjęcie nie istnieje.');

  assertCanManage(ctx.actorRole, ctx.actorId, existing.userId);

  // Walidacja serviceId — musi być w specjalizacjach właściciela zdjęcia
  // (a nie aktualnego usera, bo admin może edytować cudzą galerię).
  if (body.serviceId !== undefined && body.serviceId !== null) {
    const link = await prisma.employeeService.findUnique({
      where: {
        userId_serviceId: { userId: existing.userId, serviceId: body.serviceId },
      },
    });
    if (!link) {
      throw new BadRequestError(
        'Wybrana usługa nie jest w specjalizacjach tego pracownika.',
      );
    }
  }

  const updated = await prisma.galleryItem.update({
    where: { id },
    data: {
      ...(body.caption !== undefined ? { caption: body.caption } : {}),
      ...(body.serviceId !== undefined ? { serviceId: body.serviceId } : {}),
      ...(body.order !== undefined ? { order: body.order } : {}),
    },
    include: INCLUDE_SERVICE,
  });

  await audit({
    userId: ctx.actorId,
    action: 'gallery.item.update',
    entity: 'GalleryItem',
    entityId: String(id),
    ip: ctx.ip,
    metadata: { ownerUserId: existing.userId, changed: Object.keys(body) },
  });

  return toDto(updated);
}

// ---------------------------------------------------------------------
// DELETE /api/gallery/:id
// ---------------------------------------------------------------------

export async function deleteItem(id: number, ctx: Actor): Promise<void> {
  const existing = await prisma.galleryItem.findUnique({
    where: { id },
    select: { id: true, userId: true, imageUrl: true, thumbnailUrl: true },
  });
  if (!existing) throw new NotFoundError('Zdjęcie nie istnieje.');

  assertCanManage(ctx.actorRole, ctx.actorId, existing.userId);

  await prisma.galleryItem.delete({ where: { id } });
  // Usuwamy pliki best-effort (storage.removeGalleryImage robi try/catch).
  await removeGalleryImage(existing.imageUrl, existing.thumbnailUrl);

  await audit({
    userId: ctx.actorId,
    action: 'gallery.item.delete',
    entity: 'GalleryItem',
    entityId: String(id),
    ip: ctx.ip,
    metadata: { ownerUserId: existing.userId },
  });
}

// ---------------------------------------------------------------------
// /api/public/gallery (bez auth)
// ---------------------------------------------------------------------

export type PublicGalleryQuery = {
  userId: number;
  serviceIds?: number[];
};

/**
 * Lista zdjęć dla portalu publicznego. Wymaga `userId`. Filtr po
 * `serviceIds` zostawia zdjęcia z `serviceId IN (...)` ORAZ zdjęcia
 * "ogólne" (`serviceId=null`) — żeby pracownik bez tagów per usługa
 * też pokazywał coś klientowi.
 *
 * Bez auth. Zwracamy tylko jeśli pracownik jest active+bookable.
 */
export async function listPublicGallery(
  query: PublicGalleryQuery,
): Promise<GalleryItemDto[]> {
  const user = await prisma.user.findUnique({
    where: { id: query.userId },
    select: { id: true, active: true, bookable: true },
  });
  if (!user || !user.active || !user.bookable) return [];

  const rows = await prisma.galleryItem.findMany({
    where: {
      userId: query.userId,
      ...(query.serviceIds && query.serviceIds.length > 0
        ? { OR: [{ serviceId: { in: query.serviceIds } }, { serviceId: null }] }
        : {}),
    },
    include: INCLUDE_SERVICE,
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
  });
  return rows.map(toDto);
}
