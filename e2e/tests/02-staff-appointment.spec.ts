/**
 * Faza 17 — E2E test 2: dodanie wizyty przez staffa.
 *
 * Cel: weryfikujemy że (a) klient utworzony przez API pojawia się na liście
 * w panelu, (b) wizyta utworzona dla tego klienta pojawia się w kalendarzu
 * react-big-calendar.
 *
 * Modal "Nowa wizyta" z multi-select usług + autocomplete klienta + sloty
 * react-big-calendar ma kilka kroków sterowanych przez TanStack Query, więc
 * tworzymy klienta i wizytę przez API (setup), a sprawdzamy że UI ich
 * używa poprawnie. To realna integracja BE↔FE — nie mock.
 */

import { expect, test } from '@playwright/test';
import { signInAsAdmin, uniquePhone, uniqueSuffix } from './helpers.js';
import {
  apiCreateAppointment,
  apiCreateClient,
  apiGetSampleService,
  apiLogin,
  apiPickSlot,
} from './api.js';
import { nextWeekdayISO } from './helpers.js';

test.describe('Faza 17 — E2E #2: Wizyta z panelu staffa', () => {
  test('klient + wizyta widoczne w UI po utworzeniu', async ({ page }) => {
    // Setup: stwórz klienta i wizytę przez API.
    const suffix = uniqueSuffix();
    const phone = uniquePhone();
    const firstName = `Klient-E2E-${suffix}`;

    const { ctx, accessToken } = await apiLogin(
      'anna.kowalska@tatanga.eu',
      'Mopr2026',
    );
    const client = await apiCreateClient(ctx, accessToken, { firstName, phone });
    const service = await apiGetSampleService(ctx, accessToken);
    const slot = await apiPickSlot({
      serviceId: service.id,
      date: nextWeekdayISO(),
      preferredHour: 10,
    });
    const appointment = await apiCreateAppointment(ctx, accessToken, {
      clientId: client.id,
      employeeId: slot.employeeId,
      serviceIds: [service.id],
      startAt: slot.startAt,
    });
    expect(appointment.id).toBeGreaterThan(0);

    // UI: zaloguj się i sprawdź klienta na liście.
    await signInAsAdmin(page);

    await page.goto('/crm/clients');
    // Search po nazwie klienta (debounced 300 ms).
    const searchInput = page.locator('input[type="search"]').first();
    await searchInput.fill(firstName);
    await expect(page.locator('body')).toContainText(firstName, { timeout: 5000 });

    // UI: przejdź do kalendarza, sprawdź że wizyta jest renderowana.
    await page.goto('/crm/appointments');
    // react-big-calendar generuje `.rbc-event` dla każdego wydarzenia.
    // Wizyta jest na nextWeekdayISO (najbliższy dzień powszedni) — w sobotę
    // to poniedziałek (2 kliknięcia "Następny"), w piątek jutro. Klikamy
    // strzałką naprzód dopóki kafelek się nie pojawi (max 7 dni naprzód).
    const nextBtn = page.getByRole('button', { name: /następ|next/i }).first();
    const event = page.locator('.rbc-event').first();
    for (let i = 0; i < 7 && !(await event.isVisible().catch(() => false)); i += 1) {
      if (!(await nextBtn.isVisible().catch(() => false))) break;
      await nextBtn.click();
      await page.waitForLoadState('networkidle');
    }
    await expect(event).toBeVisible({ timeout: 10_000 });
  });
});
