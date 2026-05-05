import type { Request, Response, NextFunction } from 'express';
import type { Role } from '@crm/shared';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';

export function authorize(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(new UnauthorizedError());
    if (!roles.includes(req.user.role)) {
      return next(new ForbiddenError(`Wymagana rola: ${roles.join(' / ')}.`));
    }
    next();
  };
}
