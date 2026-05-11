import { logger } from '../logger.js';
import type { EmailProvider, EmailSendResult } from './EmailProvider.js';

export class MockEmailProvider implements EmailProvider {
  readonly name = 'mock' as const;
  readonly active = false;
  readonly fromAddress: string | null;

  constructor(fromAddress: string | null) {
    this.fromAddress = fromAddress;
  }

  async send(args: {
    to: string;
    subject: string;
    text: string;
    html?: string;
  }): Promise<EmailSendResult> {
    const externalId = `mock-email-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    logger.info(
      {
        email: { provider: 'mock', to: args.to, subject: args.subject, externalId },
      },
      `[email:mock] would send email to ${args.to}`,
    );
    return { externalId };
  }
}
