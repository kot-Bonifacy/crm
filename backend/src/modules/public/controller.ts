import type { Request, Response } from 'express';
import type {
  PublicAvailabilityQuery,
  PublicAvailabilityResponse,
  PublicBookingCreateRequest,
  PublicBookingCreatedResponse,
  PublicBookingDetail,
  PublicBookingRescheduleRequest,
  PublicEmployeeItem,
  PublicEmployeesQuery,
  PublicServiceItem,
} from '@crm/shared';
import { ipFromReq } from '../../utils/audit.js';
import { BadRequestError } from '../../utils/errors.js';
import * as service from './service.js';

export async function getServicesList(
  _req: Request,
  res: Response<PublicServiceItem[]>,
): Promise<void> {
  res.json(await service.listServices());
}

export async function getEmployeesList(
  req: Request,
  res: Response<PublicEmployeeItem[]>,
): Promise<void> {
  const query = req.query as unknown as PublicEmployeesQuery;
  res.json(await service.listEmployees(query));
}

export async function getAvailability(
  req: Request,
  res: Response<PublicAvailabilityResponse>,
): Promise<void> {
  const query = req.query as unknown as PublicAvailabilityQuery;
  res.json(await service.getAvailability(query));
}

export async function postBooking(
  req: Request,
  res: Response<PublicBookingCreatedResponse>,
): Promise<void> {
  const body = req.body as PublicBookingCreateRequest;
  const created = await service.createBooking(body, { ip: ipFromReq(req) });
  res.status(201).json(created);
}

export async function getBookingByToken(
  req: Request,
  res: Response<PublicBookingDetail>,
): Promise<void> {
  const raw = req.params.cancelToken;
  const token = (typeof raw === 'string' ? raw : '').trim();
  if (!token) throw new BadRequestError('Brak tokenu.');
  res.json(await service.getByToken(token));
}

export async function postCancelByToken(
  req: Request,
  res: Response<{ id: number; cancelledAt: string }>,
): Promise<void> {
  const raw = req.params.cancelToken;
  const token = (typeof raw === 'string' ? raw : '').trim();
  if (!token) throw new BadRequestError('Brak tokenu.');
  res.json(await service.cancelByToken(token, { ip: ipFromReq(req) }));
}

export async function postRescheduleByToken(
  req: Request,
  res: Response<PublicBookingCreatedResponse>,
): Promise<void> {
  const raw = req.params.cancelToken;
  const token = (typeof raw === 'string' ? raw : '').trim();
  if (!token) throw new BadRequestError('Brak tokenu.');
  const body = req.body as PublicBookingRescheduleRequest;
  res.json(await service.rescheduleByToken(token, body, { ip: ipFromReq(req) }));
}
