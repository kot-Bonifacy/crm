import type { Request, Response } from 'express';
import type {
  ScheduleExceptionCreate,
  ScheduleExceptionItem,
  ScheduleExceptionListQuery,
} from '@crm/shared';
import { BadRequestError, ForbiddenError, UnauthorizedError } from '../../utils/errors.js';
import { ipFromReq } from '../../utils/audit.js';
import * as service from './service.js';

function actor(req: Request) {
  if (!req.user) throw new UnauthorizedError();
  return { actorId: req.user.id, actorRole: req.user.role, ip: ipFromReq(req) };
}

function parseId(req: Request): number {
  const n = Number(req.params.id);
  if (!Number.isInteger(n) || n <= 0) throw new BadRequestError('Nieprawidłowe ID.');
  return n;
}

export async function getList(
  req: Request,
  res: Response<ScheduleExceptionItem[]>,
): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const items = await service.list(
    req.query as unknown as ScheduleExceptionListQuery,
    { id: req.user.id, role: req.user.role },
  );
  res.json(items);
}

export async function postCreate(
  req: Request,
  res: Response<ScheduleExceptionItem>,
): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const body = req.body as ScheduleExceptionCreate;

  // RECEPTION i ADMIN mogą zarządzać wyjątkami dla każdego pracownika.
  // EMPLOYEE w F6 nie ma uprawnień do mutacji (matryca: tylko 👁️).
  if (req.user.role === 'EMPLOYEE') {
    throw new ForbiddenError('Pracownik nie może dodawać wyjątków grafiku.');
  }

  const item = await service.create(body, actor(req));
  res.status(201).json(item);
}

export async function deleteOne(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  if (req.user.role === 'EMPLOYEE') {
    throw new ForbiddenError('Pracownik nie może usuwać wyjątków grafiku.');
  }
  await service.remove(parseId(req), actor(req));
  res.status(204).end();
}
