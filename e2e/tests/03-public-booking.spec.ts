/**
 * Faza 17 — E2E test 3: publiczna rezerwacja przez portal /crm/rezerwacja.
 *
 * Cel: pełny przekrój 4 kroków kreatora (Usługi → Pracownik → Termin → Dane).
 * Bez auth — to publiczny flow klienta. Najważniejszy test funkcjonalny F17.
 *
 * Selektory:
 *   - krok 1: pierwszy checkbox w pierwszym `<ul>` (= pierwsza usługa
 *     pierwszej kategorii). Klikamy w label, nie w sam input — kliknięcie
 *     w label też przełącza checkbox.
 *   - krok 2: kliknięcie w EmployeeCard automatycznie przechodzi do kroku 3.
 *     Wybieramy DRUGĄ kartę (pierwsza to "Dowolny", druga to konkretny
 *     pracownik — bardziej deterministyczne).
 *   - krok 3: po podmianie natywnego inputa na popover z react-day-picker:
 *     klikamy trigger (button[aria-haspopup="dialog"]), wybieramy dzień
 *     `[data-day="<jutro-ISO>"]` z DayPickera. Sloty to `<button>` w gridzie.
 *     Klikamy pierwszy widoczny.
 *   - krok 4: form z 3 zgodami; potrzeba zaznaczyć RODO + SMS (wymagane).
 */

import { expect, test } from '@playwright/test';
import { nextWeekdayISO, uniquePhone, uniqueSuffix } from './helpers.js';

test.describe('Faza 17 — E2E #3: Publiczna rezerwacja', () => {
  test('kreator 4 kroki → ekran sukcesu z linkami anuluj/przełóż', async ({ page }) => {
    const suffix = uniqueSuffix();
    const phone = uniquePhone();

    await page.goto('/crm/rezerwacja');

    // ---- KROK 1: Usługi ----
    await expect(page.locator('h1').first()).toBeVisible();
    // Banner cookies przykrywa dolną część widoku — od razu zamykamy,
    // żeby nie blokował kliknięć w niższe pola.
    const cookieBtn = page.getByRole('button', { name: /rozumiem|got it|accept/i });
    if (await cookieBtn.isVisible().catch(() => false)) await cookieBtn.click();

    // Pierwszy checkbox w pierwszej liście usług (kategoria Fryzjer w seedzie).
    await page.locator('ul input[type="checkbox"]').first().check();
    await page.getByRole('button', { name: /dalej|next/i }).click();

    // ---- KROK 2: Pracownik ----
    // Druga „karta" — pierwsza to „Dowolny pracownik", druga to konkretny.
    // EmployeeCard ma <button onClick={onPick}> wewnątrz <li>, więc trzeba
    // kliknąć właśnie ten button (kliknięcie w <li> samo nic nie robi).
    await expect(page.locator('h1').first()).toContainText(/pracownik|stylist|specialist/i);
    await page.waitForLoadState('networkidle');
    // Klikamy drugi <li> (pierwszy to "Dowolny"). Wewnątrz każdej karty jest
    // <button onClick={onPick}> — wybieramy pierwszy button w drugim <li>.
    await page.locator('ul > li').nth(1).locator('button').first().click();

    // ---- KROK 3: Termin ----
    await expect(page.locator('h1').first()).toContainText(/termin|date|appointment/i);
    // Otwórz popover z DayPickerem i wybierz dzień jutrzejszy.
    // Trigger to nasz przycisk z aria-haspopup="dialog" (DatePickerPopover).
    const triggerBtn = page.locator('button[aria-haspopup="dialog"]');
    await triggerBtn.click();
    // DayPicker v10 renderuje <td role="gridcell" data-day="YYYY-MM-DD">
    // z <button> w środku. Klikamy button po data-day najbliższego dnia
    // powszedniego (seed grafików tylko pn-pt — niedziela = brak slotów).
    const targetDay = nextWeekdayISO();
    const dayCell = page.locator(`[data-day="${targetDay}"] button`);
    await expect(dayCell).toBeVisible({ timeout: 5_000 });
    await dayCell.click();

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
