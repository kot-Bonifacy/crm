import type { Request, Response } from 'express';
import type { LoyaltyCardDetail, LoyaltyManualDiscountUpdate } from '@crm/shared';
import { BadRequestError, UnauthorizedError } from '../../utils/errors.js';
import { ipFromReq } from '../../utils/audit.js';
import * as service from './service.js';

function actor(req: Request) {
  if (!req.user) throw new UnauthorizedError();
  return { actorId: req.user.id, actorRole: req.user.role, ip: ipFromReq(req) };
}

function parseClientId(req: Request): number {
  const id = Number(req.params.clientId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new BadRequestError('Nieprawidłowe id klienta.');
  }
  return id;
}

export async function getCard(
  req: Request,
  res: Response<LoyaltyCardDetail>,
): Promise<void> {
  const clientId = parseClientId(req);
  const card = await service.getCard(clientId);
  res.json(card);
}

export async function patchManualDiscount(
  req: Request,
  res: Response<LoyaltyCardDetail>,
): Promise<void> {
  const clientId = parseClientId(req);
  const updated = await service.setManualDiscount(
    clientId,
    req.body as LoyaltyManualDiscountUpdate,
    actor(req),
  );
  res.json(updated);
}
