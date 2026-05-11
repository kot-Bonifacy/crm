import nodemailer, { type Transporter } from 'nodemailer';
import { logger } from '../logger.js';
import type { EmailProvider, EmailSendResult } from './EmailProvider.js';

export type SmtpConfig = {
  host: string;
  port: number;
  user: string;
  password: string;
  from: string;
};

/**
 * Provider SMTP przez nodemailer. Tworzy transporter raz w konstruktorze
 * (connection pool po stronie nodemailera). Jeśli host/user/password
 * nie są ustawione — `active=false` i `send` rzuca wyjątek.
 *
 * `secure` automatycznie z portu: 465 → TLS od początku, inne → STARTTLS.
 */
export class SmtpEmailProvider implements EmailProvider {
  readonly name = 'smtp' as const;
  readonly active: boolean;
  readonly fromAddress: string | null;

  private transporter: Transporter | null = null;

  constructor(private readonly config: SmtpConfig) {
    this.active = Boolean(config.host && config.user && config.password);
    this.fromAddress = config.from || null;
    if (!this.active) {
      logger.warn(
        '[email:smtp] EMAIL_PROVIDER=smtp ale brak SMTP_HOST/SMTP_USER/SMTP_PASSWORD — wysyłka będzie się kończyć błędem.',
      );
      return;
    }
    this.transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.port === 465,
      auth: { user: config.user, pass: config.password },
    });
  }

  async send(args: {
    to: string;
    subject: string;
    text: string;
    html?: string;
  }): Promise<EmailSendResult> {
    if (!this.transporter) {
      throw new Error('SmtpEmailProvider nie jest skonfigurowany.');
    }
    const info = await this.transporter.sendMail({
      from: this.config.from,
      to: args.to,
      subject: args.subject,
      text: args.text,
      html: args.html,
    });
    return { externalId: info.messageId ?? `smtp-${Date.now()}` };
  }
}
