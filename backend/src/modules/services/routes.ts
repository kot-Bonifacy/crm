import { Router, type Request, type Response, type NextFunction } from 'express';
import {
  ServiceCreateSchema,
  ServiceListQuerySchema,
  ServiceUpdateSchema,
} from '@crm/shared';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './controller.js';

export const servicesRouter: Router = Router();

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

// Lista usług dostępna każdemu zalogowanemu (potrzebne np. recepcji do tworzenia wizyt).
servicesRouter.get(
  '/',
  authenticate,
  validate(ServiceListQuerySchema, 'query'),
  wrap(controller.getList),
);
servicesRouter.get('/:id', authenticate, wrap(controller.getOne));

// Mutacje — tylko admin.
servicesRouter.post(
  '/',
  authenticate,
  authorize('ADMIN'),
  validate(ServiceCreateSchema),
  wrap(controller.postCreate),
);
servicesRouter.patch(
  '/:id',
  authenticate,
  authorize('ADMIN'),
  validate(ServiceUpdateSchema),
  wrap(controller.patchUpdate),
);
servicesRouter.delete(
  '/:id',
  authenticate,
  authorize('ADMIN'),
  wrap(controller.deleteOne),
);
servicesRouter.post(
  '/:id/activate',
  authenticate,
  authorize('ADMIN'),
  wrap(controller.postActivate),
);
