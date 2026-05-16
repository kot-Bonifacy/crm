import type { Request, Response } from 'express';
import type { ClientMainNote, ClientMainNoteUpsertRequest } from '@crm/shared';
import { BadRequestError, UnauthorizedError } from '../../utils/errors.js';
import { ipFromReq } from '../../utils/audit.js';
import * as service from './service.js';

function actor(req: Request) {
  if (!req.user) throw new UnauthorizedError();
  return { actorId: req.user.id, actorRole: req.user.role, ip: ipFromReq(req) };
}

function parseClientId(req: Request): number {
  const n = Number(req.params.id);
  if (!Number.isInteger(n) || n <= 0) {
    throw new BadRequestError('Nieprawidłowe ID klienta.');
  }
  return n;
}

/** GET /api/clients/:id/main-note — 200 z notatką lub `null`. */
export async function getOne(
  req: Request,
  res: Response<ClientMainNote | null>,
): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const clientId = parseClientId(req);
  const item = await service.getForClient(clientId, {
    id: req.user.id,
    role: req.user.role,
  });
  res.json(item);
}

/** PUT /api/clients/:id/main-note — upsert. 200 (zaktualizowana lub utworzona). */
export async function putUpsert(
  req: Request,
  res: Response<ClientMainNote>,
): Promise<void> {
  const clientId = parseClientId(req);
  const item = await service.upsertForClient(
    clientId,
    req.body as ClientMainNoteUpsertRequest,
    actor(req),
  );
  res.status(200).json(item);
}

/** DELETE /api/clients/:id/main-note — 204. */
export async function deleteOne(req: Request, res: Response): Promise<void> {
  const clientId = parseClientId(req);
  await service.deleteForClient(clientId, actor(req));
  res.status(204).send();
}
