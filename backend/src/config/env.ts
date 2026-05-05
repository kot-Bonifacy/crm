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
