import { Router, type Request, type Response, type NextFunction } from 'express';
import { NoteCreateSchema, NoteUpdateSchema } from '@crm/shared';
import { authenticate } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './controller.js';

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

/**
 * Sub-router montowany w `appointmentsRouter` na ścieżce `/:id/notes`.
 * Zachowujemy parametr `id` z rodzica (mergeParams).
 *
 * Trasy:
 *   GET  /api/appointments/:id/notes
 *   POST /api/appointments/:id/notes
 */
export const appointmentNotesRouter: Router = Router({ mergeParams: true });

appointmentNotesRouter.use(authenticate);

appointmentNotesRouter.get('/', wrap(controller.getListForAppointment));
appointmentNotesRouter.post(
  '/',
  validate(NoteCreateSchema),
  wrap(controller.postCreateForAppointment),
);

/**
 * Standalone router pod `/api/notes` — edycja i usuwanie notatki niezależnie
 * od jej wizyty (nie potrzebujemy `appointmentId` w URL).
 */
export const notesRouter: Router = Router();

notesRouter.use(authenticate);

notesRouter.patch('/:id', validate(NoteUpdateSchema), wrap(controller.patchUpdate));
notesRouter.delete('/:id', wrap(controller.deleteOne));
