import { Router, type Request, type Response, type NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import { LoginRequestSchema } from '@crm/shared';
import { authenticate } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './controller.js';

export const authRouter: Router = Router();

// W trybie test wyłączamy limit — testy E2E i jednostkowe wielokrotnie
// uderzają w /login (i wpadałyby w 429), a w produkcji limit zostaje.
const loginLimiter =
  process.env.NODE_ENV === 'test'
    ? (_req: Request, _res: Response, next: NextFunction) => next()
    : rateLimit({
        windowMs: 15 * 60 * 1000, // 15 min
        limit: 5,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: {
          error: {
            code: 'TOO_MANY_REQUESTS',
            message: 'Za dużo prób logowania. Spróbuj za 15 minut.',
          },
        },
      });

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

authRouter.post('/login', loginLimiter, validate(LoginRequestSchema), wrap(controller.postLogin));
authRouter.post('/refresh', wrap(controller.postRefresh));
authRouter.post('/logout', wrap(controller.postLogout));
authRouter.get('/me', authenticate, wrap(controller.getMe));
