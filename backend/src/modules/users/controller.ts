import type { Request, Response } from 'express';
import type {
  PasswordResetRequest,
  UserCreateRequest,
  UserDetail,
  UserDirectoryItem,
  UserDirectoryQuery,
  UserListItem,
  UserListQuery,
  UserServicesUpdateRequest,
  UserUpdateRequest,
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

export async function getDirectory(
  req: Request,
  res: Response<UserDirectoryItem[]>,
): Promise<void> {
  const items = await service.directory(req.query as unknown as UserDirectoryQuery);
  res.json(items);
}

export async function getList(req: Request, res: Response<UserListItem[]>): Promise<void> {
  const items = await service.list(req.query as unknown as UserListQuery);
  res.json(items);
}

export async function getOne(req: Request, res: Response<UserDetail>): Promise<void> {
  const user = await service.get(parseId(req));
  res.json(user);
}

export async function postCreate(req: Request, res: Response<UserDetail>): Promise<void> {
  const user = await service.create(req.body as UserCreateRequest, actor(req));
  res.status(201).json(user);
}

export async function patchUpdate(req: Request, res: Response<UserDetail>): Promise<void> {
  const user = await service.update(parseId(req), req.body as UserUpdateRequest, actor(req));
  res.json(user);
}

export async function deleteOne(req: Request, res: Response<UserDetail>): Promise<void> {
  const user = await service.deactivate(parseId(req), actor(req));
  res.json(user);
}

export async function postActivate(req: Request, res: Response<UserDetail>): Promise<void> {
  const user = await service.activate(parseId(req), actor(req));
  res.json(user);
}

export async function postPasswordReset(req: Request, res: Response): Promise<void> {
  const body = req.body as PasswordResetRequest;
  await service.resetPassword(parseId(req), body.password, actor(req));
  res.status(204).end();
}

export async function putServices(req: Request, res: Response<UserDetail>): Promise<void> {
  const user = await service.setServices(
    parseId(req),
    req.body as UserServicesUpdateRequest,
    actor(req),
  );
  res.json(user);
}
