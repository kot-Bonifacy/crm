import type { Request, Response } from 'express';
import type {
  ServiceCreateRequest,
  ServiceItem,
  ServiceListQuery,
  ServiceUpdateRequest,
} from '@crm/shared';
import { BadRequestError, UnauthorizedError } from '../../utils/errors.js';
import { ipFromReq } from '../../utils/audit.js';
import * as service from './service.js';

function actor(req: Request) {
  if (!req.user) throw new UnauthorizedError();
  return { actorId: req.user.id, ip: ipFromReq(req) };
}

function parseId(req: Request): number {
  const raw = req.params.id;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new BadRequestError('Nieprawidłowe ID.');
  return n;
}

export async function getList(req: Request, res: Response<ServiceItem[]>): Promise<void> {
  const items = await service.list(req.query as unknown as ServiceListQuery);
  res.json(items);
}

export async function getOne(req: Request, res: Response<ServiceItem>): Promise<void> {
  const item = await service.get(parseId(req));
  res.json(item);
}

export async function postCreate(req: Request, res: Response<ServiceItem>): Promise<void> {
  const item = await service.create(req.body as ServiceCreateRequest, actor(req));
  res.status(201).json(item);
}

export async function patchUpdate(req: Request, res: Response<ServiceItem>): Promise<void> {
  const item = await service.update(parseId(req), req.body as ServiceUpdateRequest, actor(req));
  res.json(item);
}

export async function deleteOne(req: Request, res: Response<ServiceItem>): Promise<void> {
  const item = await service.deactivate(parseId(req), actor(req));
  res.json(item);
}

export async function postActivate(req: Request, res: Response<ServiceItem>): Promise<void> {
  const item = await service.activate(parseId(req), actor(req));
  res.json(item);
}
