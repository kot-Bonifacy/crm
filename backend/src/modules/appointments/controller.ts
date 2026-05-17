import type { Request, Response } from 'express';
import type {
  AppointmentCancelRequest,
  AppointmentCompleteRequest,
  AppointmentCreateRequest,
  AppointmentItem,
  AppointmentListQuery,
  AppointmentUpdateRequest,
  OverdueAppointmentsQuery,
  OverdueCount,
} from '@crm/shared';
import { BadRequestError, UnauthorizedError } from '../../utils/errors.js';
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
  res: Response<AppointmentItem[]>,
): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const items = await service.list(req.query as unknown as AppointmentListQuery, {
    id: req.user.id,
    role: req.user.role,
  });
  res.json(items);
}

export async function getOne(
  req: Request,
  res: Response<AppointmentItem>,
): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const item = await service.get(parseId(req), { id: req.user.id, role: req.user.role });
  res.json(item);
}

export async function postCreate(
  req: Request,
  res: Response<AppointmentItem>,
): Promise<void> {
  const item = await service.create(req.body as AppointmentCreateRequest, actor(req));
  res.status(201).json(item);
}

export async function patchUpdate(
  req: Request,
  res: Response<AppointmentItem>,
): Promise<void> {
  const item = await service.update(parseId(req), req.body as AppointmentUpdateRequest, actor(req));
  res.json(item);
}

export async function postCancel(
  req: Request,
  res: Response<AppointmentItem>,
): Promise<void> {
  const body = req.body as AppointmentCancelRequest;
  const item = await service.cancel(parseId(req), body.reason ?? null, actor(req));
  res.json(item);
}

export async function postComplete(
  req: Request,
  res: Response<AppointmentItem>,
): Promise<void> {
  const body = (req.body as AppointmentCompleteRequest | undefined) ?? {};
  const item = await service.complete(parseId(req), actor(req), {
    force: body.force ?? false,
  });
  res.json(item);
}

export async function postUncomplete(
  req: Request,
  res: Response<AppointmentItem>,
): Promise<void> {
  const item = await service.uncomplete(parseId(req), actor(req));
  res.json(item);
}

export async function postNoShow(
  req: Request,
  res: Response<AppointmentItem>,
): Promise<void> {
  const item = await service.markNoShow(parseId(req), actor(req));
  res.json(item);
}

export async function getOverdue(
  req: Request,
  res: Response<AppointmentItem[]>,
): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const items = await service.listOverdue(
    req.query as unknown as OverdueAppointmentsQuery,
    { id: req.user.id, role: req.user.role },
  );
  res.json(items);
}

export async function getOverdueCount(
  req: Request,
  res: Response<OverdueCount>,
): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const result = await service.countOverdue({
    id: req.user.id,
    role: req.user.role,
  });
  res.json(result);
}
