import type { Request, Response } from 'express';
import type { WeeklySchedulePut, WeeklyScheduleResponse } from '@crm/shared';
import { BadRequestError, ForbiddenError, UnauthorizedError } from '../../utils/errors.js';
import { ipFromReq } from '../../utils/audit.js';
import * as service from './service.js';

function actor(req: Request) {
  if (!req.user) throw new UnauthorizedError();
  return { actorId: req.user.id, actorRole: req.user.role, ip: ipFromReq(req) };
}

function parseUserId(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new BadRequestError('Nieprawidłowe userId.');
  return n;
}

export async function getOne(
  req: Request,
  res: Response<WeeklyScheduleResponse>,
): Promise<void> {
  const userId = parseUserId(req.params.userId);
  // EMPLOYEE może odczytać tylko własny grafik.
  if (req.user!.role === 'EMPLOYEE' && req.user!.id !== userId) {
    throw new ForbiddenError('Pracownik widzi wyłącznie własny grafik.');
  }
  const data = await service.getForUser(userId);
  res.json(data);
}

export async function putReplace(
  req: Request,
  res: Response<WeeklyScheduleResponse>,
): Promise<void> {
  const userId = parseUserId(req.params.userId);
  const data = await service.replaceForUser(
    userId,
    req.body as WeeklySchedulePut,
    actor(req),
  );
  res.json(data);
}
