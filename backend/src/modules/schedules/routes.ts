import { Router, type Request, type Response, type NextFunction } from 'express';
import { WeeklySchedulePutSchema } from '@crm/shared';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './controller.js';

export const schedulesRouter: Router = Router();

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

schedulesRouter.use(authenticate);

// Odczyt — wszyscy zalogowani; EMPLOYEE może oglądać tylko własny grafik
// (egzekwowane w controller.getOne).
schedulesRouter.get('/:userId', wrap(controller.getOne));

// Edycja — ADMIN i RECEPTION (matryca uprawnień, sekcja 6 CLAUDE.md).
schedulesRouter.put(
  '/:userId',
  authorize('ADMIN', 'RECEPTION'),
  validate(WeeklySchedulePutSchema),
  wrap(controller.putReplace),
);
