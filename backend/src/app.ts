import express, { type Express, type Request, type Response } from 'express';
import cors, { type CorsOptions } from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { env, isProd } from './config/env.js';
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

  // Faza 17 — helmet z konfiguracją dla SPA serwowanego z tego samego origin
  // przez nginx-gateway. CSP wyłączamy domyślnie (nagłówki dla HTML pochodzą
  // od nginx-gateway/SPA), ale crossOriginResourcePolicy ustawiamy na
  // `same-site`, żeby pliki galerii (F16) działały z domeny gateway-a.
  // HSTS zostawiamy nginx-owi VPS-a (ma cert TLS dla całej domeny).
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'same-site' },
      crossOriginEmbedderPolicy: false,
      hsts: false,
    }),
  );

  // Faza 17 — CORS. W dev (origin=*) zwracamy `true`, w prod akceptujemy tylko
  // listę z env. `credentials: true` jest wymagane dla refresh-cookie.
  const corsOptions: CorsOptions = (() => {
    if (env.CORS_ORIGIN.trim() === '*') {
      return { origin: true, credentials: true };
    }
    const allowList = env.CORS_ORIGIN.split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      origin(origin, cb) {
        // Same-origin (origin undefined) zawsze OK — przeglądarka tak właśnie
        // wysyła żądania z naszego SPA przez nginx-gateway. Public portal też
        // chodzi z `tatanga.eu` więc trafi do allowList.
        if (!origin) return cb(null, true);
        if (allowList.includes(origin)) return cb(null, true);
        return cb(new Error(`CORS: origin ${origin} not allowed`));
      },
      credentials: true,
    };
  })();
  app.use(cors(corsOptions));

  app.use(express.json());
  app.use(cookieParser());

  // Logujemy efektywną konfigurację — pomocne przy debugowaniu produkcji.
  logger.info(
    { cors: env.CORS_ORIGIN, isProd, cookieSecure: env.COOKIE_SECURE },
    '[app] security config',
  );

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
