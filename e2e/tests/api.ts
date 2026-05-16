/**
 * Faza 17 — helpery do API backendu wywoływane z testów E2E.
 *
 * Filozofia: testy które weryfikują UI publiczny i login — robią to przez
 * Playwright. Setup danych dla scenariuszy (klient, wizyta, rezerwacja
 * publiczna jako wejście do testu anulowania) idzie przez API, bo modale
 * panelu mają wiele kroków, react-big-calendar i dropdowny — selektory by
 * były wrażliwe i kontekst testu byłby pochłonięty mechaniką UI zamiast
 * sprawdzaną funkcjonalnością.
 */

import { request, type APIRequestContext } from '@playwright/test';

// `baseURL` w Playwright newContext nie wspiera path-segmentu (new URL
// nadpisuje go gdy ścieżki wywołań zaczynają się od `/`). Trzymamy więc
// gołe host:port, a `/api/...` dokładamy w każdym wywołaniu.
const API_BASE = 'http://localhost:5000';

export async function apiLogin(email: string, password: string): Promise<{
  ctx: APIRequestContext;
  accessToken: string;
}> {
  const ctx = await request.newContext({ baseURL: API_BASE });
  const res = await ctx.post('/api/auth/login', { data: { email, password } });
  if (!res.ok()) {
    throw new Error(`Login API failed: ${res.status()} ${await res.text()}`);
  }
  const body = (await res.json()) as { accessToken: string };
  return { ctx, accessToken: body.accessToken };
}

export async function apiCreateClient(
  ctx: APIRequestContext,
  token: string,
  data: { firstName: string; lastName?: string; phone: string },
): Promise<{ id: number }> {
  const res = await ctx.post('/api/clients', {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      firstName: data.firstName,
      lastName: data.lastName ?? null,
      phone: data.phone,
      email: null,
      notes: null,
      marketingConsent: false,
      rodoConsent: true,
    },
  });
  if (!res.ok()) {
    throw new Error(`Create client failed: ${res.status()} ${await res.text()}`);
  }
  return (await res.json()) as { id: number };
}

/**
 * Pobiera id pierwszej aktywnej usługi (jako admin). Używane do
 * konstruowania zapytań o sloty/wizyty.
 */
export async function apiGetSampleService(
  ctx: APIRequestContext,
  token: string,
): Promise<{ id: number; name: string }> {
  const res = await ctx.get('/api/services', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const services = (await res.json()) as Array<{ id: number; name: string; active: boolean }>;
  const active = services.find((s) => s.active);
  if (!active) throw new Error('No active service in seed');
  return { id: active.id, name: active.name };
}

/**
 * Wybiera konkretnego pracownika + slot dla podanej usługi i daty.
 * Idzie przez publiczny `/availability` — najbardziej deterministyczne,
 * bo to dokładnie ten algorytm który będzie użyty do rzeczywistej rezerwacji.
 * Zwraca pierwszy slot >= preferredHour (lub w ogóle pierwszy, jeśli nie ma).
 */
export async function apiPickSlot(args: {
  serviceId: number;
  date: string; // YYYY-MM-DD
  preferredHour?: number;
}): Promise<{ employeeId: number; startAt: string }> {
  const ctx = await request.newContext({ baseURL: API_BASE });
  const res = await ctx.get(`/api/public/availability`, {
    params: { serviceIds: String(args.serviceId), date: args.date },
  });
  if (!res.ok()) {
    throw new Error(`Availability failed: ${res.status()} ${await res.text()}`);
  }
  const body = (await res.json()) as {
    slots: Array<{ startAt: string; employeeId: number }>;
  };
  if (body.slots.length === 0) throw new Error(`No slots available for ${args.date}`);

  const preferred = args.preferredHour;
  const match = preferred
    ? body.slots.find((s) => new Date(s.startAt).getHours() >= preferred)
    : undefined;
  const pick = match ?? body.slots[0];
  return { employeeId: pick.employeeId, startAt: pick.startAt };
}

/** Zachowane dla kompatybilności — opakowanie `apiGetSampleService` + `apiPickSlot`. */
export async function apiGetSampleBookable(
  ctx: APIRequestContext,
  token: string,
): Promise<{ userId: number; serviceId: number }> {
  const svc = await apiGetSampleService(ctx, token);
  const tomorrow = (() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate(),
    ).padStart(2, '0')}`;
  })();
  const slot = await apiPickSlot({ serviceId: svc.id, date: tomorrow });
  return { userId: slot.employeeId, serviceId: svc.id };
}

export async function apiCreateAppointment(
  ctx: APIRequestContext,
  token: string,
  data: { clientId: number; employeeId: number; serviceIds: number[]; startAt: string },
): Promise<{ id: number; startAt: string }> {
  const res = await ctx.post('/api/appointments', {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      clientId: data.clientId,
      employeeId: data.employeeId,
      services: data.serviceIds.map((id, order) => ({ serviceId: id, order })),
      startAt: data.startAt,
      status: 'BOOKED',
      force: false,
    },
  });
  if (!res.ok()) {
    throw new Error(`Create appointment failed: ${res.status()} ${await res.text()}`);
  }
  return (await res.json()) as { id: number; startAt: string };
}

/** Public booking — bez auth. Payload zagnieżdżony w `client` (Faza 9). */
export async function apiCreatePublicBooking(data: {
  serviceIds: number[];
  employeeId: number;
  startAt: string;
  firstName: string;
  phone: string;
}): Promise<{ id: number; cancelToken: string }> {
  const ctx = await request.newContext({ baseURL: API_BASE });
  const res = await ctx.post('/api/public/bookings', {
    data: {
      serviceIds: data.serviceIds,
      employeeId: data.employeeId,
      startAt: data.startAt,
      client: {
        firstName: data.firstName,
        lastName: null,
        phone: data.phone,
        email: null,
        rodoConsent: true,
        smsConsent: true,
        marketingConsent: false,
        locale: 'PL',
      },
    },
  });
  if (!res.ok()) {
    throw new Error(`Public booking failed: ${res.status()} ${await res.text()}`);
  }
  const body = (await res.json()) as { appointmentId: number; cancelToken: string };
  return { id: body.appointmentId, cancelToken: body.cancelToken };
}

/**
 * Liczy najbliższy slot, w którym pracownik na pewno pracuje (jutro między
 * 10:00 a 16:00 — w seedzie wszyscy bookable mają godziny w tym oknie).
 * Format ISO 8601 z lokalnym offset (Europe/Warsaw +01:00 zimą / +02:00 latem).
 */
export function tomorrowSlotISO(hour = 10): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}
