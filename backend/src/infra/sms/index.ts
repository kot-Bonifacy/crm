import { env } from '../../config/env.js';
import { GsmGatewayProvider } from './GsmGatewayProvider.js';
import { MockSmsProvider } from './MockSmsProvider.js';
import { SmsApiProvider } from './SmsApiProvider.js';
import type { SmsProvider } from './SmsProvider.js';

/**
 * Factory provider'a SMS — wybór wg `env.SMS_PROVIDER`.
 *
 * Singleton: instancjonujemy raz i reużywamy. Provider trzyma config
 * (token/url/from) — gdyby kiedyś chcieć go zmienić w runtime, trzeba
 * by ten singleton zresetować (na razie nie potrzebujemy).
 */
let instance: SmsProvider | null = null;

export function getSmsProvider(): SmsProvider {
  if (instance) return instance;

  switch (env.SMS_PROVIDER) {
    case 'smsapi':
      instance = new SmsApiProvider(env.SMSAPI_TOKEN, env.SMSAPI_FROM);
      break;
    case 'gsm':
      instance = new GsmGatewayProvider(env.GSM_GATEWAY_URL, env.GSM_GATEWAY_TOKEN);
      break;
    case 'mock':
    default:
      instance = new MockSmsProvider();
      break;
  }
  return instance;
}

/** Test helper — pozwala podstawić własną implementację (vitest). */
export function __setSmsProviderForTest(p: SmsProvider | null): void {
  instance = p;
}

export type { SmsProvider } from './SmsProvider.js';
