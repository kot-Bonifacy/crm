import { Router, type Request, type Response, type NextFunction } from 'express';
import {
  CommissionCalculateQuerySchema,
  CommissionExportQuerySchema,
  CommissionRuleCreateSchema,
  CommissionRuleListQuerySchema,
  CommissionRuleUpdateSchema,
} from '@crm/shared';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './controller.js';

export const commissionsRouter: Router = Router();

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

commissionsRouter.use(authenticate);

// CRUD reguł — TYLKO ADMIN (matryca RBAC sekcji 6 CLAUDE.md).
commissionsRouter.get(
  '/rules',
  authorize('ADMIN'),
  validate(CommissionRuleListQuerySchema, 'query'),
  wrap(controller.listRules),
);
commissionsRouter.post(
  '/rules',
  authorize('ADMIN'),
  validate(CommissionRuleCreateSchema, 'body'),
  wrap(controller.createRule),
);
commissionsRouter.patch(
  '/rules/:id',
  authorize('ADMIN'),
  validate(CommissionRuleUpdateSchema, 'body'),
  wrap(controller.updateRule),
);
commissionsRouter.delete('/rules/:id', authorize('ADMIN'), wrap(controller.deleteRule));

// Wyliczenie + eksport — ADMIN (dowolny userId) + EMPLOYEE (tylko własne).
// RECEPTION nie ma dostępu do modułu rozliczeń (matryca RBAC).
commissionsRouter.get(
  '/calculate',
  authorize('ADMIN', 'EMPLOYEE'),
  validate(CommissionCalculateQuerySchema, 'query'),
  wrap(controller.calculate),
);
commissionsRouter.get(
  '/export',
  authorize('ADMIN', 'EMPLOYEE'),
  validate(CommissionExportQuerySchema, 'query'),
  wrap(controller.exportCsv),
);
