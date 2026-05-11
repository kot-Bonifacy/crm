import { logger } from '../logger.js';
import type { SmsProvider, SmsSendResult } from './SmsProvider.js';

/**
 * Integracja z SMSAPI.pl (https://ssl.smsapi.pl/sms.do).
 *
 * Aktywacja:
 *   1. Załóż konto na smsapi.pl (free tier: 25 wiadomości testowych).
 *   2. Doładuj — od 49 PLN brutto = ~290 SMS-ów po 0,17 PLN/SMS.
 *   3. Zweryfikuj nazwę nadawcy (np. "Studio_Piek") — bezpłatnie max 14 dni.
 *   4. W panelu wygeneruj OAuth token i wpisz do `.env` jako `SMSAPI_TOKEN`.
 *   5. Ustaw `SMSAPI_FROM=NazwaNadawcy` i `SMS_PROVIDER=smsapi`.
 *
 * Klucze API: https://smsapi.pl/docs/sms/send
 *
 * UWAGA: implementacja celowo prosta — fetch bez retry (retry obsługuje
 * kolejka w notifications/service.ts). Błąd 4xx = `failed`, błąd sieci
 * = wyjątek (kolejka spróbuje ponownie z eksponencjalnym opóźnieniem).
 */
export class SmsApiProvider implements SmsProvider {
  readonly name = 'smsapi' as const;
  readonly active: boolean;

  constructor(
    private readonly token: string,
    private readonly from: string,
  ) {
    this.active = Boolean(token && from);
    if (!this.active) {
      logger.warn(
        '[sms:smsapi] SMS_PROVIDER=smsapi ale brak SMSAPI_TOKEN/SMSAPI_FROM — wysyłka będzie się kończyć błędem.',
      );
    }
  }

  async send(to: string, message: string): Promise<SmsSendResult> {
    if (!this.active) {
      throw new Error('SmsApiProvider nie jest skonfigurowany (brak token/from).');
    }

    const params = new URLSearchParams({
      to,
      message,
      from: this.from,
      format: 'json',
      encoding: 'utf-8',
    });

    const res = await fetch('https://api.smsapi.pl/sms.do', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`SMSAPI error ${res.status}: ${text || res.statusText}`);
    }

    type SmsApiOk = { count: number; list: Array<{ id: string; status: string }> };
    type SmsApiErr = { error: number; message: string };
    const json = (await res.json()) as SmsApiOk | SmsApiErr;

    if ('error' in json) {
      throw new Error(`SMSAPI error ${json.error}: ${json.message}`);
    }

    const first = json.list[0];
    if (!first) throw new Error('SMSAPI response without messages');
    return { externalId: first.id, status: 'queued' };
  }
}
