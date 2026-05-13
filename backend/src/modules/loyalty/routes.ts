import { Router, type Request, type Response, type NextFunction } from 'express';
import { LoyaltyManualDiscountUpdateSchema } from '@crm/shared';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './controller.js';

export const loyaltyRouter: Router = Router();

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

loyaltyRouter.use(authenticate);

// GET — podgląd karty. Decyzja: dostępne dla ADMIN i RECEPTION (operacyjnie
// recepcja musi widzieć "ten klient ma 10% zniżki" gdy zapisuje wizytę).
// EMPLOYEE bez dostępu (RBAC matryca CLAUDE.md — nie operuje prowizjami /
// kartami klientów). Sam egzekwujemy w routerze — service.ts dodatkowo
// rzuca ForbiddenError przy PATCH gdyby ktoś obszedł router.
loyaltyRouter.get(
  '/cards/:clientId',
  authorize('ADMIN', 'RECEPTION'),
  wrap(controller.getCard),
);

loyaltyRouter.patch(
  '/cards/:clientId/manual-discount',
  authorize('ADMIN'),
  validate(LoyaltyManualDiscountUpdateSchema, 'body'),
  wrap(controller.patchManualDiscount),
);
