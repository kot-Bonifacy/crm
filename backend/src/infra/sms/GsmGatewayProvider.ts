import { logger } from '../logger.js';
import type { SmsProvider, SmsSendResult } from './SmsProvider.js';

/**
 * Integracja z bramką GSM (np. SMSEagle, Playsms, Gammu HTTP API).
 *
 * Bramka to sprzęt z kartą SIM (~1500–4000 PLN jednorazowo + abonament SIM
 * np. 30 PLN/m-c). SMS-y "darmowe" w ramach pakietu operatora.
 *
 * Aktywacja:
 *   1. Postaw bramkę pod adresem dostępnym z VPS-a (np. SSH tunel, VPN,
 *      lub publiczny IP z ograniczeniem na firewallu).
 *   2. Wygeneruj API token (lub user/pass).
 *   3. Wpisz do `.env`:
 *        SMS_PROVIDER=gsm
 *        GSM_GATEWAY_URL=https://<host>:<port>/api/v2/messages
 *        GSM_GATEWAY_TOKEN=<bearer token>
 *
 * Format request/response zależny od konkretnej bramki — implementacja
 * zakłada standardowy SMSEagle JSON API. Przy innym sprzęcie podmień
 * payload + parsing odpowiedzi.
 */
export class GsmGatewayProvider implements SmsProvider {
  readonly name = 'gsm' as const;
  readonly active: boolean;

  constructor(
    private readonly url: string,
    private readonly token: string,
  ) {
    this.active = Boolean(url && token);
    if (!this.active) {
      logger.warn(
        '[sms:gsm] SMS_PROVIDER=gsm ale brak GSM_GATEWAY_URL/GSM_GATEWAY_TOKEN — wysyłka będzie się kończyć błędem.',
      );
    }
  }

  async send(to: string, message: string): Promise<SmsSendResult> {
    if (!this.active) {
      throw new Error('GsmGatewayProvider nie jest skonfigurowany (brak url/token).');
    }

    const res = await fetch(this.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ to: [to], text: message }),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`GSM gateway error ${res.status}: ${text || res.statusText}`);
    }

    type GsmOk = { uuid?: string; messages?: Array<{ uuid?: string; id?: string }> };
    const json = (await res.json().catch(() => ({}))) as GsmOk;
    const externalId =
      json.uuid ??
      json.messages?.[0]?.uuid ??
      json.messages?.[0]?.id ??
      `gsm-${Date.now()}`;
    return { externalId, status: 'queued' };
  }
}
