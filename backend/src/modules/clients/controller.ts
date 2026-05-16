import type { Request, Response } from 'express';
import type {
  ClientCreateRequest,
  ClientDetail,
  ClientExport,
  ClientHistoryQuery,
  ClientHistoryResponse,
  ClientListQuery,
  ClientListResponse,
  ClientUpdateRequest,
} from '@crm/shared';
import { BadRequestError, UnauthorizedError } from '../../utils/errors.js';
import { ipFromReq } from '../../utils/audit.js';
import * as service from './service.js';

function actor(req: Request) {
  if (!req.user) throw new UnauthorizedError();
  return { actorId: req.user.id, actorRole: req.user.role, ip: ipFromReq(req) };
}

function parseId(req: Request): number {
  const raw = req.params.id;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new BadRequestError('Nieprawidłowe ID.');
  return n;
}

export async function getList(req: Request, res: Response<ClientListResponse>): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const result = await service.list(req.query as unknown as ClientListQuery, {
    id: req.user.id,
    role: req.user.role,
  });
  res.json(result);
}

export async function getOne(req: Request, res: Response<ClientDetail>): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const client = await service.get(parseId(req), { id: req.user.id, role: req.user.role });
  res.json(client);
}

export async function postCreate(req: Request, res: Response<ClientDetail>): Promise<void> {
  const client = await service.create(req.body as ClientCreateRequest, actor(req));
  res.status(201).json(client);
}

export async function patchUpdate(req: Request, res: Response<ClientDetail>): Promise<void> {
  const client = await service.update(
    parseId(req),
    req.body as ClientUpdateRequest,
    actor(req),
  );
  res.json(client);
}

export async function postAnonymize(req: Request, res: Response<ClientDetail>): Promise<void> {
  const client = await service.anonymize(parseId(req), actor(req));
  res.json(client);
}

export async function getExport(req: Request, res: Response<ClientExport>): Promise<void> {
  const data = await service.exportData(parseId(req), actor(req));
  res.json(data);
}

export async function getHistory(
  req: Request,
  res: Response<ClientHistoryResponse>,
): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const result = await service.getHistory(
    parseId(req),
    req.query as unknown as ClientHistoryQuery,
    { id: req.user.id, role: req.user.role },
  );
  res.json(result);
}
