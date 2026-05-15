/**
 * Zadania cron.
 *
 *   - co minutę: `processQueue` (F10) — wysyła oczekujące SMS/EMAIL,
 *   - raz dziennie o `REMINDER_HOUR_OF_DAY` (F10): `generateReminders`
 *     — tworzy REMINDER_24H dla wizyt jutrzejszych,
 *   - raz dziennie o `BACKUP_HOUR_OF_DAY` (F17): backup SQLite + rotacja.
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
import { runBackupAndRotate } from '../backup/service.js';

let queueTask: ScheduledTask | null = null;
let reminderTask: ScheduledTask | null = null;
let backupTask: ScheduledTask | null = null;

export function startCronJobs(): void {
  if (isTest) {
    logger.info('[cron] skipping in test env');
    return;
  }
  if (queueTask || reminderTask || backupTask) {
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

  // Raz dziennie o BACKUP_HOUR_OF_DAY:00 (Faza 17).
  backupTask = cron.schedule(
    `0 ${env.BACKUP_HOUR_OF_DAY} * * *`,
    () => {
      runBackupAndRotate().catch((err: unknown) => {
        logger.error({ err }, '[cron] backup failed');
      });
    },
    { timezone: env.TZ },
  );

  logger.info(
    {
      queue: '* * * * *',
      reminders: `0 ${env.REMINDER_HOUR_OF_DAY} * * *`,
      backup: `0 ${env.BACKUP_HOUR_OF_DAY} * * *`,
      tz: env.TZ,
    },
    '[cron] jobs started',
  );
}

export function stopCronJobs(): void {
  queueTask?.stop();
  reminderTask?.stop();
  backupTask?.stop();
  queueTask = null;
  reminderTask = null;
  backupTask = null;
}
