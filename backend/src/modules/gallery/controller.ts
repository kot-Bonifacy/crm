import type { Request, Response } from 'express';
import {
  GalleryItemCreateSchema,
  type GalleryItemDto,
  type GalleryItemUpdateRequest,
  type GalleryListQuery,
} from '@crm/shared';
import { BadRequestError, UnauthorizedError } from '../../utils/errors.js';
import { ipFromReq } from '../../utils/audit.js';
import * as service from './service.js';

function actor(req: Request) {
  if (!req.user) throw new UnauthorizedError();
  return { actorId: req.user.id, actorRole: req.user.role, ip: ipFromReq(req) };
}

function parseIdParam(req: Request, key = 'id'): number {
  const raw = req.params[key];
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    throw new BadRequestError(`Nieprawidłowe id w parametrze ${key}.`);
  }
  return id;
}

export async function getList(
  req: Request,
  res: Response<GalleryItemDto[]>,
): Promise<void> {
  const query = req.query as unknown as GalleryListQuery;
  res.json(await service.listItems(query));
}

export async function postItem(
  req: Request,
  res: Response<GalleryItemDto>,
): Promise<void> {
  const ctx = actor(req);
  if (!req.file) {
    throw new BadRequestError('Brak pliku w polu "image" (multipart/form-data).');
  }
  // multer zostawia pola formularza w req.body — walidujemy je tutaj
  // (route używa multera przed validate, więc body to surowe stringi).
  const parsedBody = GalleryItemCreateSchema.safeParse(req.body);
  if (!parsedBody.success) {
    throw new BadRequestError('Walidacja nie powiodła się.', parsedBody.error.flatten());
  }

  // userId: admin może podać przez form/query, pracownik domyślnie własny.
  // Service.assertCanManage i tak sprawdzi że to ma sens.
  const rawUserId = (req.body as Record<string, unknown>).userId ?? req.query.userId;
  let userId: number;
  if (typeof rawUserId === 'string' && rawUserId.length > 0) {
    const n = Number(rawUserId);
    if (!Number.isInteger(n) || n <= 0) {
      throw new BadRequestError('Nieprawidłowe userId.');
    }
    userId = n;
  } else if (typeof rawUserId === 'number') {
    userId = rawUserId;
  } else {
    userId = ctx.actorId;
  }

  const created = await service.createItem(
    {
      userId,
      body: parsedBody.data,
      file: { buffer: req.file.buffer, mimetype: req.file.mimetype, size: req.file.size },
    },
    ctx,
  );
  res.status(201).json(created);
}

export async function patchItem(
  req: Request,
  res: Response<GalleryItemDto>,
): Promise<void> {
  const id = parseIdParam(req);
  const body = req.body as GalleryItemUpdateRequest;
  const updated = await service.updateItem(id, body, actor(req));
  res.json(updated);
}

export async function deleteItem(req: Request, res: Response): Promise<void> {
  const id = parseIdParam(req);
  await service.deleteItem(id, actor(req));
  res.status(204).end();
}

// ---------------------------------------------------------------------
// Public gallery (bez auth) — używamy z modułu public/
// ---------------------------------------------------------------------

export async function getPublicList(
  req: Request,
  res: Response<GalleryItemDto[]>,
): Promise<void> {
  // userId wymagane.
  const userIdRaw = req.query.userId;
  const userId = Number(userIdRaw);
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new BadRequestError('userId jest wymagane i musi być dodatnią liczbą.');
  }

  // serviceIds: CSV "1,2,3".
  const csv = typeof req.query.serviceIds === 'string' ? req.query.serviceIds : '';
  const serviceIds = csv
    ? csv.split(',').map((x) => Number.parseInt(x, 10)).filter((n) => Number.isInteger(n) && n > 0)
    : undefined;

  const items = await service.listPublicGallery({ userId, serviceIds });
  res.json(items);
}
