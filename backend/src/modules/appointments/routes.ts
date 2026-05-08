import { Router, type Request, type Response, type NextFunction } from 'express';
import {
  AppointmentCancelSchema,
  AppointmentCreateSchema,
  AppointmentListQuerySchema,
  AppointmentUpdateSchema,
} from '@crm/shared';
import { authenticate } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { appointmentNotesRouter } from '../notes/routes.js';
import * as controller from './controller.js';

export const appointmentsRouter: Router = Router();

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

appointmentsRouter.use(authenticate);

// Lista — wszyscy zalogowani; EMPLOYEE jest filtrowany do własnych wizyt
// w controllerze (zgodnie z matrycą RBAC).
appointmentsRouter.get(
  '/',
  validate(AppointmentListQuerySchema, 'query'),
  wrap(controller.getList),
);

appointmentsRouter.get('/:id', wrap(controller.getOne));

// Tworzenie — ADMIN/RECEPTION dowolne, EMPLOYEE tylko sobie
// (sprawdzane w service.create).
appointmentsRouter.post(
  '/',
  validate(AppointmentCreateSchema),
  wrap(controller.postCreate),
);

appointmentsRouter.patch(
  '/:id',
  validate(AppointmentUpdateSchema),
  wrap(controller.patchUpdate),
);

appointmentsRouter.post(
  '/:id/cancel',
  validate(AppointmentCancelSchema),
  wrap(controller.postCancel),
);

appointmentsRouter.post('/:id/complete', wrap(controller.postComplete));
appointmentsRouter.post('/:id/no-show', wrap(controller.postNoShow));

// Notatki w obrębie wizyty (Faza 8). Sub-router współdzieli auth z parentem,
// ale ponieważ ma własne `use(authenticate)`, działa też zamontowany
// niezależnie. Standalone PATCH/DELETE jest pod `/api/notes/:id`.
appointmentsRouter.use('/:id/notes', appointmentNotesRouter);
