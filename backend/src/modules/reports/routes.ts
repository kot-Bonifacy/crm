import { Router, type Request, type Response, type NextFunction } from 'express';
import {
  ReportsExportQuerySchema,
  ReportsRangeQuerySchema,
  TopServicesQuerySchema,
} from '@crm/shared';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './controller.js';

export const reportsRouter: Router = Router();

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

// Wszystkie raporty są tylko dla ADMINA (matryca RBAC sekcji 6 CLAUDE.md).
reportsRouter.use(authenticate);
reportsRouter.use(authorize('ADMIN'));

reportsRouter.get(
  '/revenue',
  validate(ReportsRangeQuerySchema, 'query'),
  wrap(controller.getRevenue),
);

reportsRouter.get(
  '/top-services',
  validate(TopServicesQuerySchema, 'query'),
  wrap(controller.getTopServices),
);

reportsRouter.get(
  '/employees-performance',
  validate(ReportsRangeQuerySchema, 'query'),
  wrap(controller.getEmployeesPerformance),
);

reportsRouter.get(
  '/export',
  validate(ReportsExportQuerySchema, 'query'),
  wrap(controller.getExport),
);
