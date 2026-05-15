/**
 * Faza 17 — E2E test 3: publiczna rezerwacja przez portal /crm/rezerwacja.
 *
 * Cel: pełny przekrój 4 kroków kreatora (Usługi → Pracownik → Termin → Dane).
 * Bez auth — to publiczny flow klienta. Najważniejszy test funkcjonalny F17.
 *
 * Selektory:
 *   - krok 1: pierwszy checkbox w `<fieldset>` (= pierwsza usługa pierwszej
 *     kategorii). Klikamy w label, nie w sam input — kliknięcie w label
 *     też przełącza checkbox.
 *   - krok 2: kliknięcie w EmployeeCard automatycznie przechodzi do kroku 3.
 *     Wybieramy DRUGĄ kartę (pierwsza to "Dowolny", druga to konkretny
 *     pracownik — bardziej deterministyczne).
 *   - krok 3: data jutrzejsza w `input[type=date]`. Sloty to `<button>`
 *     w gridzie. Klikamy pierwszy widoczny.
 *   - krok 4: form z 3 zgodami; potrzeba zaznaczyć RODO + SMS (wymagane).
 */

import { expect, test } from '@playwright/test';
import { tomorrowDateISO, uniquePhone, uniqueSuffix } from './helpers.js';

test.describe('Faza 17 — E2E #3: Publiczna rezerwacja', () => {
  test('kreator 4 kroki → ekran sukcesu z linkami anuluj/przełóż', async ({ page }) => {
    const suffix = uniqueSuffix();
    const phone = uniquePhone();

    await page.goto('/rezerwacja');

    // ---- KROK 1: Usługi ----
    await expect(page.locator('h1').first()).toBeVisible();
    // Pierwszy checkbox w pierwszym fieldset (jakkolwiek nazwany kategoria
    // w seedzie — Fryzjer/Kosmetyka).
    await page.locator('fieldset input[type="checkbox"]').first().check();
    await page.getByRole('button', { name: /dalej|next/i }).click();

    // ---- KROK 2: Pracownik ----
    // Druga „karta" — pierwsza to „Dowolny pracownik", druga to konkretny.
    // Karty są klikalne (cały <li> reaguje na onPick wewnątrz EmployeeCard).
    // Klikamy z opóźnieniem żeby query availability nie zatkał.
    await expect(page.locator('h1').first()).toContainText(/pracownik|stylist|specialist/i);
    // Czekamy aż lista pracowników się załaduje (TanStack Query).
    await page.waitForLoadState('networkidle');
    // Drugi `<li>` zawiera konkretnego pracownika (pierwszy to "Dowolny").
    const secondCard = page.locator('ul > li').nth(1);
    await secondCard.click();

    // ---- KROK 3: Termin ----
    await expect(page.locator('h1').first()).toContainText(/termin|date|appointment/i);
    // Wpisujemy datę jutrzejszą.
    const dateInput = page.locator('input[type="date"]');
    await dateInput.fill(tomorrowDateISO());

    // Czekamy aż sloty się załadują — pierwszy `<button>` w gridzie 3-6 kolumn.
    await page.waitForLoadState('networkidle');
    const slotButtons = page.locator('.grid button');
    await expect(slotButtons.first()).toBeVisible({ timeout: 7_000 });
    await slotButtons.first().click();

    // ---- KROK 4: Dane ----
    await expect(page.locator('h1').first()).toContainText(/dane|details|data/i);

    // Wypełnij wymagane pola — pierwszy text-input to firstName, telefon to type=tel.
    await page.locator('input[type="text"]').first().fill(`E2E-Klient-${suffix}`);
    await page.locator('input[type="tel"]').fill(phone);

    // Zaznacz wymagane zgody (RODO + SMS). Marketing zostaje odznaczony.
    await page.locator('input[type="checkbox"]').nth(0).check(); // RODO
    await page.locator('input[type="checkbox"]').nth(1).check(); // SMS

    // Submit.
    await page.getByRole('button', { name: /zarezerwuj|book|submit/i }).click();

    // ---- SUCCESS ----
    // Ekran sukcesu ma zielony banner i linki do anuluj/przełóż.
    await expect(page.locator('body')).toContainText(/anuluj|cancel/i, { timeout: 10_000 });
    await expect(page.locator('body')).toContainText(/przełóż|reschedule|przesun/i);
  });
});
