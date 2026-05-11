import { env } from './config/env.js';
import { createApp } from './app.js';
import { startCronJobs } from './infra/jobs/index.js';
import { logger } from './infra/logger.js';

const app = createApp();

app.listen(env.PORT, () => {
  logger.info(`[backend] Listening on http://localhost:${env.PORT}`);
  logger.info(`[backend] Health: http://localhost:${env.PORT}/api/health`);
  startCronJobs();
});
