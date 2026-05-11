import type { Request, Response } from 'express';
import type {
  NotificationItem,
  NotificationListQuery,
  NotificationListResponse,
  NotificationProvidersStatus,
} from '@crm/shared';
import { BadRequestError, UnauthorizedError } from '../../utils/errors.js';
import * as service from './service.js';

function parseId(req: Request): number {
  const n = Number(req.params.id);
  if (!Number.isInteger(n) || n <= 0) throw new BadRequestError('Nieprawidłowe ID.');
  return n;
}

export async function getInAppList(
  req: Request,
  res: Response<NotificationListResponse>,
): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const result = await service.listInApp(
    req.user.id,
    req.query as unknown as NotificationListQuery,
  );
  res.json(result);
}

export async function postRead(
  req: Request,
  res: Response<NotificationItem>,
): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const item = await service.markAsRead(req.user.id, parseId(req));
  res.json(item);
}

export async function postReadAll(
  req: Request,
  res: Response<{ updated: number }>,
): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const result = await service.markAllAsRead(req.user.id);
  res.json(result);
}

export async function getProviders(
  _req: Request,
  res: Response<NotificationProvidersStatus>,
): Promise<void> {
  res.json(service.getProvidersStatus());
}
