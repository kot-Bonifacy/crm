/**
 * Faza 17 — Playwright E2E.
 *
 * Uruchomienie:
 *   npm run e2e:install   # pierwszy raz — chromium + deps
 *   npm run e2e           # cała suite (5 scenariuszy)
 *   npm run e2e:ui        # interaktywny UI
 *
 * Webservery: backend (port 5000 z .env.e2e i osobną bazą `e2e.db`) +
 * frontend Vite (port 5173). `reuseExistingServer` true w trybie dev, false
 * w CI — pozwala szybciej iterować lokalnie nie restartując serwerów.
 *
 * Baza E2E:
 *   - globalSetup resetuje `e2e.db` (`prisma migrate reset --force`) i robi
 *     seed (admin: anna.kowalska@tatanga.eu / Mopr2026).
 *   - 1 worker (sequential) — testy modyfikują współdzielony stan
 *     (klienci, wizyty, powiadomienia). Równoległość ryzykowałaby flaky.
 */

import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const BASE_URL = 'http://localhost:5173';
const APP_URL = `${BASE_URL}/crm/`;
const ENV_FILE = path.resolve(__dirname, '.env.e2e');

export default defineConfig({
  testDir: './e2e/tests',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [['html', { open: 'never' }], ['list']]
    : [['list']],

  globalSetup: './e2e/global-setup.ts',
  timeout: 30_000,
  expect: { timeout: 5_000 },

  use: {
    baseURL: BASE_URL,
    actionTimeout: 7_000,
    navigationTimeout: 15_000,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    locale: 'pl-PL',
    timezoneId: 'Europe/Warsaw',
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],

  webServer: [
    {
      command: `npx dotenv -e ${ENV_FILE} -- tsx watch src/index.ts`,
      cwd: path.resolve(__dirname, 'backend'),
      url: 'http://localhost:5000/api/health',
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      command: 'npm run dev',
      cwd: path.resolve(__dirname, 'frontend'),
      // Trailing slash istotny: Vite serwuje SPA pod /crm/ (z `/`); bez
      // końcowego slasha curl/Playwright dostaje 404 i myśli, że serwer
      // nie wstał → próbuje wystartować nowy mimo reuseExistingServer.
      url: APP_URL,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
});
