import type { Request, Response, NextFunction } from 'express';
import type { ZodSchema } from 'zod';
import { BadRequestError } from '../utils/errors.js';

type Source = 'body' | 'query' | 'params';

/**
 * Waliduje wskazaną część żądania (body/query/params) podanym schematem zod.
 * Po sukcesie podmienia req[source] na sparsowane (i scoerced) dane.
 */
export function validate<T>(schema: ZodSchema<T>, source: Source = 'body') {
  return (req: Request, _res: Response, next: NextFunction) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      const details = result.error.flatten();
      return next(new BadRequestError('Walidacja nie powiodła się.', details));
    }
    (req as Record<Source, unknown>)[source] = result.data;
    next();
  };
}
