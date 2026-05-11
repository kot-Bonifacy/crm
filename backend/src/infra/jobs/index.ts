/**
 * Zadania cron (Faza 10).
 *
 *   - co minutę: `processQueue` — wysyła oczekujące SMS/EMAIL,
 *   - raz dziennie o godz. `REMINDER_HOUR_OF_DAY`: `generateReminders`
 *     — tworzy REMINDER_24H dla wizyt jutrzejszych.
 *
 * Cron NIE startuje w środowisku testowym (NODE_ENV=test) — vitest
 * nie powinien mieć efektów ubocznych w tle. W razie potrzeby testy
 * wywołują funkcje serwisu bezpośrednio.
 */

import cron, { type ScheduledTask } from 'node-cron';
import { env, isTest } from '../../config/env.js';
import { logger } from '../logger.js';
import {
  generateReminders,
  processQueue,
} from '../../modules/notifications/service.js';

let queueTask: ScheduledTask | null = null;
let reminderTask: ScheduledTask | null = null;

export function startCronJobs(): void {
  if (isTest) {
    logger.info('[cron] skipping in test env');
    return;
  }
  if (queueTask || reminderTask) {
    logger.warn('[cron] already started — skipping');
    return;
  }

  // Co minutę — bez sekundy 0 podanej, node-cron przyjmuje 5 pól.
  queueTask = cron.schedule(
    '* * * * *',
    () => {
      processQueue().catch((err: unknown) => {
        logger.error({ err }, '[cron] processQueue failed');
      });
    },
    { timezone: env.TZ },
  );

  // Raz dziennie o REMINDER_HOUR_OF_DAY:00.
  reminderTask = cron.schedule(
    `0 ${env.REMINDER_HOUR_OF_DAY} * * *`,
    () => {
      generateReminders().catch((err: unknown) => {
        logger.error({ err }, '[cron] generateReminders failed');
      });
    },
    { timezone: env.TZ },
  );

  logger.info(
    {
      queue: '* * * * *',
      reminders: `0 ${env.REMINDER_HOUR_OF_DAY} * * *`,
      tz: env.TZ,
    },
    '[cron] notification jobs started',
  );
}

export function stopCronJobs(): void {
  queueTask?.stop();
  reminderTask?.stop();
  queueTask = null;
  reminderTask = null;
}
