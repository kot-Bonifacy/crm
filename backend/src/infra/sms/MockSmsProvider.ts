import { logger } from '../logger.js';
import type { SmsProvider, SmsSendResult } from './SmsProvider.js';

/**
 * Provider mockowy (dev/test). Loguje treść SMS-a do strukturalnego logu
 * i symuluje wysyłkę. NIE wysyła nic do realnej bramki — to jest klucz
 * do tego, że można uruchomić cały system bez kosztów (sekcja 11 CLAUDE.md).
 *
 * `active=false` — `/notifications/providers` po stronie panelu admina
 * pokaże, że SMS jest w trybie mock i wymaga aktywacji.
 */
export class MockSmsProvider implements SmsProvider {
  readonly name = 'mock' as const;
  readonly active = false;

  async send(to: string, message: string): Promise<SmsSendResult> {
    const externalId = `mock-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    logger.info(
      {
        sms: { provider: 'mock', to, length: message.length, externalId },
        message,
      },
      `[sms:mock] would send SMS to ${to}`,
    );
    return { externalId, status: 'queued' };
  }
}
