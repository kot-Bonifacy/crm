import { Router, type Request, type Response, type NextFunction } from 'express';
import { NotificationListQuerySchema } from '@crm/shared';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './controller.js';

export const notificationsRouter: Router = Router();

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

notificationsRouter.use(authenticate);

// In-app — każdy zalogowany ma dostęp do swoich powiadomień.
notificationsRouter.get(
  '/in-app',
  validate(NotificationListQuerySchema, 'query'),
  wrap(controller.getInAppList),
);
notificationsRouter.post('/in-app/:id/read', wrap(controller.postRead));
notificationsRouter.post('/in-app/read-all', wrap(controller.postReadAll));

// Status providerów — tylko admin (sekcja 6 RBAC: ustawienia systemu).
notificationsRouter.get(
  '/providers',
  authorize('ADMIN'),
  wrap(controller.getProviders),
);
