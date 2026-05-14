import express, { type Express, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { logger } from './infra/logger.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { authRouter } from './modules/auth/routes.js';
import { usersRouter } from './modules/users/routes.js';
import { servicesRouter } from './modules/services/routes.js';
import { clientsRouter } from './modules/clients/routes.js';
import { schedulesRouter } from './modules/schedules/routes.js';
import { scheduleExceptionsRouter } from './modules/scheduleExceptions/routes.js';
import { appointmentsRouter } from './modules/appointments/routes.js';
import { notesRouter } from './modules/notes/routes.js';
import { notificationsRouter } from './modules/notifications/routes.js';
import { publicRouter } from './modules/public/routes.js';
import { reportsRouter } from './modules/reports/routes.js';
import { commissionsRouter } from './modules/commissions/routes.js';
import { loyaltyRouter } from './modules/loyalty/routes.js';
import { galleryRouter } from './modules/gallery/routes.js';

export function createApp(): Express {
  const app = express();
  app.set('trust proxy', 1); // ufamy nginx-gateway / Vite proxy w X-Forwarded-For

  app.use(
    pinoHttp({
      logger,
      autoLogging: { ignore: (req: { url?: string }) => req.url === '/api/health' },
    }),
  );
  app.use(helmet());
  app.use(
    cors({
      origin: true,
      credentials: true,
    }),
  );
  app.use(express.json());
  app.use(cookieParser());

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'crm-backend',
      version: '0.1.0',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/services', servicesRouter);
  app.use('/api/clients', clientsRouter);
  app.use('/api/schedules', schedulesRouter);
  app.use('/api/schedule-exceptions', scheduleExceptionsRouter);
  app.use('/api/appointments', appointmentsRouter);
  app.use('/api/notes', notesRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/public', publicRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/commissions', commissionsRouter);
  app.use('/api/loyalty', loyaltyRouter);
  app.use('/api/gallery', galleryRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
