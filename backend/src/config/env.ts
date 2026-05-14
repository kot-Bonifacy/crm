/**
 * Walidowany dostęp do zmiennych środowiskowych.
 * Pojedynczy punkt prawdy — wszystkie inne moduły importują `env`,
 * a nie czytają `process.env.*` bezpośrednio.
 */

import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  TZ: z.string().default('Europe/Warsaw'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL jest wymagane'),

  JWT_SECRET: z
    .string()
    .min(16, 'JWT_SECRET powinien mieć co najmniej 16 znaków (zalecane 64).'),
  JWT_REFRESH_SECRET: z
    .string()
    .min(16, 'JWT_REFRESH_SECRET powinien mieć co najmniej 16 znaków (zalecane 64).'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL: z.string().default('7d'),

  // Cookie path widziany przez przeglądarkę. Domyślnie ścieżka publiczna
  // przez nginx-gateway: `/stronka/api/auth`.
  COOKIE_PATH: z.string().default('/stronka/api/auth'),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),

  // Faza 10 — Powiadomienia
  SMS_PROVIDER: z.enum(['mock', 'smsapi', 'gsm']).default('mock'),
  SMSAPI_TOKEN: z.string().optional().default(''),
  SMSAPI_FROM: z.string().optional().default(''),
  GSM_GATEWAY_URL: z.string().optional().default(''),
  GSM_GATEWAY_TOKEN: z.string().optional().default(''),

  EMAIL_PROVIDER: z.enum(['mock', 'smtp']).default('mock'),
  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASSWORD: z.string().optional().default(''),
  EMAIL_FROM: z.string().default('Studio Piękności <noreply@tatanga.eu>'),

  REMINDER_HOUR_OF_DAY: z.coerce.number().int().min(0).max(23).default(9),

  /**
   * Faza 15 — karty lojalnościowe (system tierowy). Decyzja użytkownika:
   * dwa progi, zniżki wymieniają się (a nie kumulują), konfiguracja w .env
   * (zmiana wymaga restartu kontenera — akceptowalne, bo to ustawienie
   * marketingowo-strategiczne, nie operacyjne).
   *
   *   visits < TIER_1_VISITS                                → 0% (brak tieru)
   *   TIER_1_VISITS <= visits < TIER_2_VISITS                → TIER_1_PERCENT
   *   visits >= TIER_2_VISITS                                → TIER_2_PERCENT
   *
   * Admin może też nadać klientowi minimalną zniżkę "wcześniej" przez
   * `LoyaltyCard.manualDiscountPercent` (override floor; nie modyfikuje
   * progu, tylko podnosi efektywną zniżkę).
   */
  LOYALTY_TIER_1_VISITS: z.coerce.number().int().min(1).default(10),
  LOYALTY_TIER_1_PERCENT: z.coerce.number().int().min(0).max(100).default(10),
  LOYALTY_TIER_2_VISITS: z.coerce.number().int().min(1).default(20),
  LOYALTY_TIER_2_PERCENT: z.coerce.number().int().min(0).max(100).default(20),

  /**
   * Bazowy URL portalu publicznego — używany do generowania linków
   * anuluj/przełóż w treści SMS/email. Domyślnie panel produkcyjny
   * pod nginx-gateway. W dev: ustaw `http://localhost:5173/stronka`.
   */
  PUBLIC_BOOKING_BASE_URL: z.string().default('https://tatanga.eu/stronka'),

  /** Branding — używany w szablonach i nagłówku email. */
  SALON_NAME: z.string().default('Studio Piękności'),
  SALON_NAME_EN: z.string().default('Beauty Studio'),
  /** Opcjonalny telefon kontaktowy salonu — dopisywany w SMS-ach. */
  SALON_PHONE: z.string().optional().default(''),

  /**
   * Faza 16 — galeria portfolio pracowników. Katalog na pliki uploadu
   * (resize + thumbnail przez sharp). W dockerze montujemy `./sqlite_data:/data`,
   * więc default `/data/uploads` ląduje na tym samym wolumenie co baza.
   * W dev (bez dockera): ustaw `UPLOADS_DIR=./sqlite_data/uploads`.
   */
  UPLOADS_DIR: z.string().default('/data/uploads'),
});

export type Env = z.infer<typeof EnvSchema>;

const parsed = EnvSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('[env] Konfiguracja środowiska niepoprawna:');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env: Env = parsed.data;
export const isProd = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
