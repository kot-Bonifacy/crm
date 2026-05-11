import { env } from '../../config/env.js';
import { MockEmailProvider } from './MockEmailProvider.js';
import { SmtpEmailProvider } from './SmtpEmailProvider.js';
import type { EmailProvider } from './EmailProvider.js';

let instance: EmailProvider | null = null;

export function getEmailProvider(): EmailProvider {
  if (instance) return instance;

  switch (env.EMAIL_PROVIDER) {
    case 'smtp':
      instance = new SmtpEmailProvider({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        user: env.SMTP_USER,
        password: env.SMTP_PASSWORD,
        from: env.EMAIL_FROM,
      });
      break;
    case 'mock':
    default:
      instance = new MockEmailProvider(env.EMAIL_FROM);
      break;
  }
  return instance;
}

export function __setEmailProviderForTest(p: EmailProvider | null): void {
  instance = p;
}

export type { EmailProvider } from './EmailProvider.js';
