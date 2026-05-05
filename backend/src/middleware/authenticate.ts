import type { Request, Response, NextFunction } from 'express';
import type { Role } from '@crm/shared';
import { verifyAccessToken } from '../modules/auth/jwt.js';
import { UnauthorizedError } from '../utils/errors.js';

declare module 'express-serve-static-core' {
  interface Request {
    user?: {
      id: number;
      email: string;
      role: Role;
    };
  }
}

export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return next(new UnauthorizedError('Brak nagłówka Authorization: Bearer.'));
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    return next(new UnauthorizedError('Pusty token.'));
  }
  try {
    const payload = verifyAccessToken(token);
    req.user = { id: payload.sub, email: payload.email, role: payload.role };
    next();
  } catch {
    next(new UnauthorizedError('Token nieprawidłowy lub wygasł.'));
  }
}
