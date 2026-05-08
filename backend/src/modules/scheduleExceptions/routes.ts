import { Router, type Request, type Response, type NextFunction } from 'express';
import {
  ScheduleExceptionCreateSchema,
  ScheduleExceptionListQuerySchema,
} from '@crm/shared';
import { authenticate } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './controller.js';

export const scheduleExceptionsRouter: Router = Router();

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

scheduleExceptionsRouter.use(authenticate);

scheduleExceptionsRouter.get(
  '/',
  validate(ScheduleExceptionListQuerySchema, 'query'),
  wrap(controller.getList),
);

// Mutacje filtrowane rolą w controllerze (EMPLOYEE → 403; ADMIN/RECEPTION → OK).
scheduleExceptionsRouter.post(
  '/',
  validate(ScheduleExceptionCreateSchema),
  wrap(controller.postCreate),
);
scheduleExceptionsRouter.delete('/:id', wrap(controller.deleteOne));
