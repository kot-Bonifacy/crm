/**
 * Faza 17 — E2E test 5: powiadomienia in-app po publicznej rezerwacji.
 *
 * Cel: weryfikujemy że stworzenie rezerwacji przez publiczny endpoint
 * generuje powiadomienie STAFF_NEW_BOOKING dla pracownika wizyty + admin/recepcja
 * (Faza 10). Po loginie do panelu dzwoneczek pokazuje niezerowy badge,
 * a dropdown listuje powiadomienie.
 *
 * NB: testy F10 jednostkowe sprawdzają samą logikę enqueue. Tu sprawdzamy
 * pełną integrację: publiczna rezerwacja → wpis w tabeli Notification →
 * GET /notifications/in-app → UI bell badge.
 */

import { expect, test } from '@playwright/test';
import {
  apiCreatePublicBooking,
  apiGetSampleService,
  apiLogin,
  apiPickSlot,
} from './api.js';
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  nextWeekdayISO,
  uniquePhone,
  uniqueSuffix,
} from './helpers.js';

test.describe('Faza 17 — E2E #5: Powiadomienia in-app', () => {
  test('publiczna rezerwacja generuje STAFF_NEW_BOOKING widoczny w dzwoneczku', async ({
    page,
  }) => {
    // Setup: stwórz publiczną rezerwację (slot 12:00 — żeby nie kolidować z 10/11).
    const { ctx, accessToken } = await apiLogin(ADMIN_EMAIL, ADMIN_PASSWORD);
    const service = await apiGetSampleService(ctx, accessToken);
    const slot = await apiPickSlot({
      serviceId: service.id,
      date: nextWeekdayISO(),
      preferredHour: 14,
    });
    const suffix = uniqueSuffix();
    const booking = await apiCreatePublicBooking({
      serviceIds: [service.id],
      employeeId: slot.employeeId,
      startAt: slot.startAt,
      firstName: `Notif-E2E-${suffix}`,
      phone: uniquePhone(),
    });
    expect(booking.id).toBeGreaterThan(0);

    // ---- LOGIN + UI ----
    await page.goto('/crm/login');
    await page.locator('#email').fill(ADMIN_EMAIL);
    await page.locator('#password').fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: /zaloguj|sign in/i }).click();
    await page.waitForURL(/\/crm\/?$/);

    // Dzwoneczek pokazuje badge > 0 (przy świeżej bazie powinien być
    // dokładnie liczba rezerwacji, ale liczbę zostawiamy luźną — testy
    // mogą się dokładać do siebie).
    const bellButton = page.getByRole('button', { name: /powiadomieni|notification/i }).first();
    await expect(bellButton).toBeVisible();

    // Badge to span w środku button-a. Sprawdźmy że ma jakąś treść liczbową.
    const badge = bellButton.locator('span');
    await expect(badge).toBeVisible({ timeout: 5_000 });
    await expect(badge).toContainText(/\d+/);

    // Otwórz dropdown i sprawdź że jest wpis o nowej rezerwacji.
    await bellButton.click();

    // Lista pokazuje się w dropdown — STAFF_NEW_BOOKING ma w temacie nazwę
    // klienta i datę. Tłumaczenie PL: „Nowa rezerwacja: …". Szukamy
    // bezpiecznie suffix-u klienta (unique per test run).
    await expect(page.locator('body')).toContainText(`Notif-E2E-${suffix}`, {
      timeout: 5_000,
    });
  });
});
