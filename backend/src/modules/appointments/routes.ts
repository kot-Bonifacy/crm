import { Router, type Request, type Response, type NextFunction } from 'express';
import {
  AppointmentCancelSchema,
  AppointmentCompleteSchema,
  AppointmentCreateSchema,
  AppointmentListQuerySchema,
  AppointmentUpdateSchema,
  OverdueAppointmentsQuerySchema,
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

// Faza 19 — zaległe wizyty (BOOKED/CONFIRMED z przeszłości).
// Te routes MUSZĄ być przed `/:id`, inaczej express dopasuje "overdue" do `:id`.
appointmentsRouter.get(
  '/overdue/count',
  wrap(controller.getOverdueCount),
);
appointmentsRouter.get(
  '/overdue',
  validate(OverdueAppointmentsQuerySchema, 'query'),
  wrap(controller.getOverdue),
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

appointmentsRouter.post(
  '/:id/complete',
  validate(AppointmentCompleteSchema),
  wrap(controller.postComplete),
);
appointmentsRouter.post('/:id/uncomplete', wrap(controller.postUncomplete));
appointmentsRouter.post('/:id/no-show', wrap(controller.postNoShow));

// Notatki w obrębie wizyty (Faza 8). Sub-router współdzieli auth z parentem,
// ale ponieważ ma własne `use(authenticate)`, działa też zamontowany
// niezależnie. Standalone PATCH/DELETE jest pod `/api/notes/:id`.
appointmentsRouter.use('/:id/notes', appointmentNotesRouter);
