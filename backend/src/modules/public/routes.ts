import { Router, type Request, type Response, type NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import {
  PublicAvailabilityQuerySchema,
  PublicBookingCreateSchema,
  PublicBookingRescheduleSchema,
  PublicEmployeesQuerySchema,
} from '@crm/shared';
import { validate } from '../../middleware/validate.js';
import * as controller from './controller.js';
import { getPublicList as getPublicGalleryList } from '../gallery/controller.js';

export const publicRouter: Router = Router();

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

/**
 * Rate-limit na mutacje publiczne (sekcja 8 CLAUDE.md):
 *   - POST /public/bookings → 10 / godzinę / IP,
 *   - POST /public/bookings/:token/cancel → ten sam limit (też mutacja),
 *   - POST /public/bookings/:token/reschedule → też.
 *
 * GET-y są poza limitem — frontend może odpytywać `/availability` przy
 * przewijaniu kalendarza.
 *
 * W środowisku testowym wyłączamy limit, żeby nie blokować runów.
 */
const writeLimiter =
  process.env.NODE_ENV === 'test'
    ? (_req: Request, _res: Response, next: NextFunction) => next()
    : rateLimit({
        windowMs: 60 * 60 * 1000,
        limit: 10,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: {
          error: {
            code: 'TOO_MANY_REQUESTS',
            message: 'Za dużo prób w krótkim czasie. Spróbuj za godzinę.',
          },
        },
      });

publicRouter.get('/services', wrap(controller.getServicesList));

publicRouter.get(
  '/employees',
  validate(PublicEmployeesQuerySchema, 'query'),
  wrap(controller.getEmployeesList),
);

publicRouter.get(
  '/availability',
  validate(PublicAvailabilityQuerySchema, 'query'),
  wrap(controller.getAvailability),
);

publicRouter.post(
  '/bookings',
  writeLimiter,
  validate(PublicBookingCreateSchema),
  wrap(controller.postBooking),
);

publicRouter.get('/bookings/:cancelToken', wrap(controller.getBookingByToken));

publicRouter.post(
  '/bookings/:cancelToken/cancel',
  writeLimiter,
  wrap(controller.postCancelByToken),
);

publicRouter.post(
  '/bookings/:cancelToken/reschedule',
  writeLimiter,
  validate(PublicBookingRescheduleSchema),
  wrap(controller.postRescheduleByToken),
);

/**
 * Faza 16 — galeria portfolio pracowników. Bez auth. Filtr po `userId`
 * (wymagany) i opcjonalny `serviceIds` (CSV: "1,2,3"). Tylko zdjęcia
 * pracowników active+bookable. Reużywa kontrolera z modułu gallery.
 */
publicRouter.get('/gallery', wrap(getPublicGalleryList));
