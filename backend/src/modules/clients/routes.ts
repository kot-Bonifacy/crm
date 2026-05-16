import { Router, type Request, type Response, type NextFunction } from 'express';
import {
  ClientCreateSchema,
  ClientHistoryQuerySchema,
  ClientListQuerySchema,
  ClientMainNoteUpsertSchema,
  ClientUpdateSchema,
} from '@crm/shared';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './controller.js';
import * as mainNoteController from '../clientNotes/controller.js';

export const clientsRouter: Router = Router();

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

clientsRouter.use(authenticate);

// Lista i szczegóły — wszyscy zalogowani (matryca: EMPLOYEE z ograniczeniem
// "swoich" wejdzie z F7, na razie czyta wszystkich).
clientsRouter.get(
  '/',
  validate(ClientListQuerySchema, 'query'),
  wrap(controller.getList),
);
clientsRouter.get('/:id', wrap(controller.getOne));

// Historia wizyt klienta + notatki widoczne dla viewera (Faza 8). Sortuje
// po startAt DESC. Filtr `search` filtruje wizyty po treści **widocznych**
// notatek.
clientsRouter.get(
  '/:id/history',
  validate(ClientHistoryQuerySchema, 'query'),
  wrap(controller.getHistory),
);

// Mutacje — ADMIN i RECEPTION.
clientsRouter.post(
  '/',
  authorize('ADMIN', 'RECEPTION'),
  validate(ClientCreateSchema),
  wrap(controller.postCreate),
);
clientsRouter.patch(
  '/:id',
  authorize('ADMIN', 'RECEPTION'),
  validate(ClientUpdateSchema),
  wrap(controller.patchUpdate),
);

// Faza 18 — Główna notatka klienta (jedna na klienta, 1:1).
// Każdy zalogowany może czytać/upsertować/usuwać zgodnie z RBAC w service.ts
// (visibility=EMPLOYEE → tylko autor + ADMIN; visibility=TEAM → wszyscy edytują;
// DELETE → autor + ADMIN).
clientsRouter.get('/:id/main-note', wrap(mainNoteController.getOne));
clientsRouter.put(
  '/:id/main-note',
  validate(ClientMainNoteUpsertSchema),
  wrap(mainNoteController.putUpsert),
);
clientsRouter.delete('/:id/main-note', wrap(mainNoteController.deleteOne));

// RODO — wyłącznie ADMIN.
clientsRouter.post(
  '/:id/anonymize',
  authorize('ADMIN'),
  wrap(controller.postAnonymize),
);
clientsRouter.get('/:id/export', authorize('ADMIN'), wrap(controller.getExport));
