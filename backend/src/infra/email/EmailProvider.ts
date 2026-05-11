/**
 * Abstrakcja provider'a email (Faza 10). Dwie implementacje:
 *   - MockEmailProvider — log do konsoli, brak realnej wysyłki.
 *   - SmtpEmailProvider — nodemailer SMTP (np. Gmail, Mailgun, dowolny SMTP).
 *
 * Email jest darmowy (na bazie istniejącego SMTP) — w odróżnieniu od SMS.
 * Domyślnie `EMAIL_PROVIDER=mock`, kupujący przełączy na `smtp` po
 * skonfigurowaniu danych dostępowych.
 */

export type EmailSendResult = {
  externalId: string;
};

export interface EmailProvider {
  readonly name: 'mock' | 'smtp';
  readonly active: boolean;
  readonly fromAddress: string | null;

  send(args: {
    to: string;
    subject: string;
    text: string;
    html?: string;
  }): Promise<EmailSendResult>;
}
