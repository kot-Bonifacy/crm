import type { Request, Response } from 'express';
import type { NoteCreateRequest, NoteItem, NoteUpdateRequest } from '@crm/shared';
import { BadRequestError, UnauthorizedError } from '../../utils/errors.js';
import { ipFromReq } from '../../utils/audit.js';
import * as service from './service.js';

function actor(req: Request) {
  if (!req.user) throw new UnauthorizedError();
  return { actorId: req.user.id, actorRole: req.user.role, ip: ipFromReq(req) };
}

function parseId(req: Request, key = 'id'): number {
  const n = Number(req.params[key]);
  if (!Number.isInteger(n) || n <= 0) {
    throw new BadRequestError('Nieprawidłowe ID.');
  }
  return n;
}

export async function getListForAppointment(
  req: Request,
  res: Response<NoteItem[]>,
): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const appointmentId = parseId(req);
  const items = await service.listForAppointment(appointmentId, {
    id: req.user.id,
    role: req.user.role,
  });
  res.json(items);
}

export async function postCreateForAppointment(
  req: Request,
  res: Response<NoteItem>,
): Promise<void> {
  const appointmentId = parseId(req);
  const item = await service.create(
    appointmentId,
    req.body as NoteCreateRequest,
    actor(req),
  );
  res.status(201).json(item);
}

export async function patchUpdate(
  req: Request,
  res: Response<NoteItem>,
): Promise<void> {
  const id = parseId(req);
  const item = await service.update(id, req.body as NoteUpdateRequest, actor(req));
  res.json(item);
}

export async function deleteOne(req: Request, res: Response): Promise<void> {
  const id = parseId(req);
  await service.remove(id, actor(req));
  res.status(204).send();
}
