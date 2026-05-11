/**
 * Abstrakcja provider'a SMS (Faza 10, sekcja 11 CLAUDE.md).
 *
 * Trzy implementacje:
 *   - MockSmsProvider — dev/test, loguje treść do konsoli, zwraca fake id.
 *   - SmsApiProvider  — produkcyjna integracja z SMSAPI.pl (HTTP).
 *   - GsmGatewayProvider — wysyłka przez własną kartę SIM (bramka GSM, REST).
 *
 * Wybór przez `env.SMS_PROVIDER` — patrz factory w `index.ts`.
 *
 * Wszystkie wysyłki idą przez kolejkę (Notification.status=PENDING),
 * provider sięga się tu wyłącznie dla kanału SMS — patrz
 * `modules/notifications/service.ts#processQueue`.
 */

export type SmsSendResult = {
  /** Identyfikator zwrócony przez bramkę (pozwala odpytać status). */
  externalId: string;
  status: 'sent' | 'queued';
};

export type SmsDeliveryStatus = 'sent' | 'delivered' | 'failed' | 'unknown';

export interface SmsProvider {
  /** Nazwa provider'a — używana do logu i `/notifications/providers`. */
  readonly name: 'mock' | 'smsapi' | 'gsm';
  /** Czy provider jest realnie aktywny (mock zawsze false). */
  readonly active: boolean;

  /** Wysyła pojedynczy SMS. Telefon w formacie E.164 (`+48...`). */
  send(to: string, message: string): Promise<SmsSendResult>;

  /**
   * Opcjonalne sprawdzenie statusu doręczenia. Mock zawsze zwraca
   * `'sent'`. Dla MVP nie używamy tego — kolejka oznacza wiadomość
   * jako SENT po sukcesie `send`.
   */
  getStatus?(externalId: string): Promise<SmsDeliveryStatus>;
}
