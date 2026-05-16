/**
 * Faza 17 — E2E test 4: anulowanie rezerwacji przez link z SMS-a.
 *
 * Cel: weryfikujemy że klient po otrzymaniu cancel-tokena (w prawdziwym
 * świecie — w SMS-ie) może wejść na `/crm/rezerwacja/anuluj/<token>`
 * i jednym kliknięciem zwolnić slot. Po anulowaniu token przestaje być
 * ważny.
 *
 * Rezerwację tworzymy przez API (niezależność od testu 3 — testy mogą
 * być uruchomione pojedynczo).
 */

import { expect, test } from '@playwright/test';
import {
  apiCreatePublicBooking,
  apiGetSampleService,
  apiLogin,
  apiPickSlot,
} from './api.js';
import { nextWeekdayISO, uniquePhone, uniqueSuffix } from './helpers.js';

test.describe('Faza 17 — E2E #4: Anulowanie rezerwacji', () => {
  test('klient anuluje przez link cancelToken; ponowne wejście pokazuje "już anulowane"', async ({
    page,
  }) => {
    // Setup: zaloguj jako admin (tylko po to żeby pobrać id usługi/pracownika),
    // utwórz publiczną rezerwację.
    const { ctx, accessToken } = await apiLogin('anna.kowalska@tatanga.eu', 'Mopr2026');
    const service = await apiGetSampleService(ctx, accessToken);
    const slot = await apiPickSlot({
      serviceId: service.id,
      date: nextWeekdayISO(),
      preferredHour: 13,
    });
    const suffix = uniqueSuffix();
    const phone = uniquePhone();
    const booking = await apiCreatePublicBooking({
      serviceIds: [service.id],
      employeeId: slot.employeeId,
      startAt: slot.startAt,
      firstName: `Cancel-E2E-${suffix}`,
      phone,
    });
    expect(booking.cancelToken).toBeTruthy();

    // ---- ANULOWANIE ----
    await page.goto(`/crm/rezerwacja/anuluj/${booking.cancelToken}`);

    // Strona pokazuje szczegóły wizyty + przycisk "Anuluj".
    await expect(page.locator('h1').first()).toContainText(/anuluj|cancel/i);
    await page.getByRole('button', { name: /anuluj|cancel|potwierdz|confirm/i }).click();

    // Ekran sukcesu — zielony banner.
    await expect(page.locator('body')).toContainText(
      /anulowan|cancelled|udało/i,
      { timeout: 5_000 },
    );

    // Ponowne wejście pod ten sam link → backend zwraca 404
    // (cancelToken został wyzerowany), strona pokazuje "już anulowane".
    await page.goto(`/crm/rezerwacja/anuluj/${booking.cancelToken}`);
    await expect(page.locator('body')).toContainText(
      /już anulowan|already|wygasł|expired|not found|nie znalez/i,
      { timeout: 5_000 },
    );
  });
});
