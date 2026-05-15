/**
 * Faza 17 — globalSetup Playwrighta.
 *
 * Resetuje bazę E2E (`backend/e2e.db`) i robi seed PRZED uruchomieniem
 * webServer-ów. Zapewnia: zalogowany admin + pracownicy + usługi +
 * grafiki tygodniowe (dane z `backend/prisma/seed.ts`).
 *
 * Wywoływane raz na całą suite. Test isolation: ponieważ wszystkie
 * scenariusze dzielą stan, kolejność testów ma znaczenie — pliki są
 * prefiksowane numerami `01-`, `02-`, … i Playwright wykonuje je w tej
 * kolejności (workers=1).
 */

import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENV_FILE = path.resolve(__dirname, '..', '.env.e2e');
const BACKEND_DIR = path.resolve(__dirname, '..', 'backend');

export default async function globalSetup(): Promise<void> {
  console.log('[e2e] resetuję bazę e2e.db + seed…');
  // `prisma migrate reset --force` robi: drop → migrate deploy → seed.
  // Hook seed (w backend/package.json prisma.seed) używa dotenv-cli + ../.env,
  // który NIE jest tym czego potrzebujemy — musimy nadpisać DATABASE_URL.
  // Najprostsze: uruchamiamy reset z env z .env.e2e (dotenv-cli przepuści
  // do wszystkich subprocesów, więc seed też trafi w e2e.db).
  execSync(`npx dotenv -e "${ENV_FILE}" -- prisma migrate reset --force --skip-generate`, {
    cwd: BACKEND_DIR,
    stdio: 'inherit',
  });
  console.log('[e2e] baza gotowa.');
}
