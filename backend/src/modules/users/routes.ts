import { Router, type Request, type Response, type NextFunction } from 'express';
import {
  PasswordResetSchema,
  UserCreateSchema,
  UserDirectoryQuerySchema,
  UserListQuerySchema,
  UserServicesUpdateSchema,
  UserUpdateSchema,
} from '@crm/shared';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './controller.js';

export const usersRouter: Router = Router();

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

usersRouter.use(authenticate);

// Skrócony katalog (id+imię+nazwisko+rola+kolor) — dla każdej zalogowanej
// roli (grafiki, wizyty, raporty potrzebują wybrać "kto"). Pełne dane HR
// poniżej zarezerwowane dla admina.
usersRouter.get(
  '/directory',
  validate(UserDirectoryQuerySchema, 'query'),
  wrap(controller.getDirectory),
);

// Pozostałe operacje — zarządzanie kadrą, tylko admin.
usersRouter.use(authorize('ADMIN'));

usersRouter.get('/', validate(UserListQuerySchema, 'query'), wrap(controller.getList));
usersRouter.get('/:id', wrap(controller.getOne));
usersRouter.post('/', validate(UserCreateSchema), wrap(controller.postCreate));
usersRouter.patch('/:id', validate(UserUpdateSchema), wrap(controller.patchUpdate));
usersRouter.delete('/:id', wrap(controller.deleteOne));
usersRouter.post('/:id/activate', wrap(controller.postActivate));
usersRouter.post(
  '/:id/password',
  validate(PasswordResetSchema),
  wrap(controller.postPasswordReset),
);
usersRouter.put(
  '/:id/services',
  validate(UserServicesUpdateSchema),
  wrap(controller.putServices),
);
