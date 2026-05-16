/**
 * Faza 17 — wspólne helpery dla testów E2E.
 *
 * Zasady:
 *   - każdy test jest niezależny (stan po seedzie + własne dane),
 *   - login zawsze przez UI (chcemy testować realny flow auth),
 *   - czekamy na `networkidle` po nawigacjach (TanStack Query często
 *     dotyka kilku endpointów na widok).
 */

import { expect, type Page } from '@playwright/test';

export const ADMIN_EMAIL = 'anna.kowalska@tatanga.eu';
export const ADMIN_PASSWORD = 'Mopr2026';

/** Loguje się jako admin. Po wyjściu — page jest na `/crm/` (dashboard). */
export async function signInAsAdmin(page: Page): Promise<void> {
  await page.goto('/crm/login');
  await page.locator('#email').fill(ADMIN_EMAIL);
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: /zaloguj|sign in/i }).click();
  // Po loginie SPA navigatuje na dashboard. URL kończy się na `/crm/` lub `/crm`.
  await page.waitForURL(/\/crm\/?$/);
}

/** Krótka pauza dla "fluent" UI animacji modali — Playwright zwykle radzi sobie sam. */
export async function waitForModal(page: Page): Promise<void> {
  await expect(page.getByRole('dialog')).toBeVisible();
}

/** Generuje unikalny suffix dla danych testowych — unika kolizji między runami. */
export function uniqueSuffix(): string {
  return `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

/**
 * Polski telefon w formacie do wpisania w UI. Zawsze inny — żeby kolejne
 * runy nie wpadały na unique-constraint Client.phone.
 */
export function uniquePhone(): string {
  const tail = String(Math.floor(100_000 + Math.random() * 899_999));
  return `+48 600 ${tail.slice(0, 3)} ${tail.slice(3)}`;
}

/**
 * Data jutrzejsza w formacie YYYY-MM-DD (lokalnej strefy). Używana w portalu
 * publicznym — `MIN_LEAD_TIME_MINUTES` jest 60, ale jutro o dowolnej porze
 * zawsze powinien być slot.
 */
export function tomorrowDateISO(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Najbliższy dzień powszedni (pon-pt) w przyszłości (≥jutro) w formacie
 * YYYY-MM-DD. Bezpieczniejszy niż `tomorrowDateISO` — seed grafików tylko
 * pn-pt, więc niedzielne uruchomienia testów inaczej kończą się "brak slotów".
 */
export function nextWeekdayISO(): string {
  const d = new Date();
  do {
    d.setDate(d.getDate() + 1);
  } while (d.getDay() === 0 || d.getDay() === 6);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
