import type { Request, Response } from 'express';
import type {
  CommissionCalculateQuery,
  CommissionCalculationResponse,
  CommissionRuleCreateRequest,
  CommissionRuleItem,
  CommissionRuleListQuery,
  CommissionRuleUpdateRequest,
} from '@crm/shared';
import { BadRequestError, UnauthorizedError } from '../../utils/errors.js';
import { ipFromReq } from '../../utils/audit.js';
import * as service from './service.js';

function actor(req: Request) {
  if (!req.user) throw new UnauthorizedError();
  return { actorId: req.user.id, actorRole: req.user.role, ip: ipFromReq(req) };
}

export async function listRules(
  req: Request,
  res: Response<CommissionRuleItem[]>,
): Promise<void> {
  const items = await service.listRules(req.query as unknown as CommissionRuleListQuery);
  res.json(items);
}

export async function createRule(
  req: Request,
  res: Response<CommissionRuleItem>,
): Promise<void> {
  const created = await service.createRule(
    req.body as CommissionRuleCreateRequest,
    actor(req),
  );
  res.status(201).json(created);
}

export async function updateRule(
  req: Request,
  res: Response<CommissionRuleItem>,
): Promise<void> {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new BadRequestError('Nieprawidłowe id reguły.');
  const updated = await service.updateRule(
    id,
    req.body as CommissionRuleUpdateRequest,
    actor(req),
  );
  res.json(updated);
}

export async function deleteRule(req: Request, res: Response): Promise<void> {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new BadRequestError('Nieprawidłowe id reguły.');
  await service.deleteRule(id, actor(req));
  res.status(204).end();
}

export async function calculate(
  req: Request,
  res: Response<CommissionCalculationResponse>,
): Promise<void> {
  const result = await service.calculate(
    req.query as unknown as CommissionCalculateQuery,
    actor(req),
  );
  res.json(result);
}

export async function exportCsv(req: Request, res: Response): Promise<void> {
  const q = req.query as unknown as CommissionCalculateQuery;
  const csv = await service.exportCsv(q, actor(req));
  const filename = `prowizje_${q.userId}_${q.month}.csv`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(csv);
}
