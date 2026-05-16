/**
 * Faza 17 — E2E test 1: login staffa przez UI.
 *
 * Cel: weryfikujemy że formularz logowania działa, że po prawidłowych
 * credentialach SPA navigatuje na dashboard, i że dashboard renderuje
 * dane zalogowanego usera.
 */

import { expect, test } from '@playwright/test';
import { ADMIN_EMAIL, ADMIN_PASSWORD, signInAsAdmin } from './helpers.js';

test.describe('Faza 17 — E2E #1: Login staffa', () => {
  test('login admina kończy się na dashboardzie z imieniem usera', async ({ page }) => {
    await page.goto('/crm/login');

    await expect(page.locator('h1')).toContainText(/zaloguj|logowanie|sign in/i);

    await page.locator('#email').fill(ADMIN_EMAIL);
    await page.locator('#password').fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: /zaloguj|sign in/i }).click();

    await page.waitForURL(/\/crm\/?$/);

    // Dashboard pokazuje imię/nazwisko admina w topbarze (avatar/initials AK).
    // Sprawdzamy że gdzieś w layout jest tekst "Anna" — bezpieczniej niż
    // celować w konkretny element.
    await expect(page.locator('body')).toContainText(/Anna/);
  });

  test('błędne credentialsy → komunikat o błędzie', async ({ page }) => {
    await page.goto('/crm/login');
    await page.locator('#email').fill('zly@example.com');
    await page.locator('#password').fill('zlehaslo');
    await page.getByRole('button', { name: /zaloguj|sign in/i }).click();

    // Powinien zostać na /login i pokazać komunikat błędu.
    await expect(page).toHaveURL(/\/crm\/login/);
    await expect(page.locator('body')).toContainText(
      /nieprawidłow|invalid|incorrect|błąd|error/i,
    );
  });

  test('signInAsAdmin helper działa (smoke dla pozostałych testów)', async ({ page }) => {
    await signInAsAdmin(page);
    await expect(page).toHaveURL(/\/crm\/?$/);
  });
});
