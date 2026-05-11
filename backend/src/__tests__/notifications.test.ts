import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { prisma } from '../infra/prisma.js';
import {
  enqueueAppointmentCancelled,
  enqueueAppointmentRescheduled,
  enqueueBookingCreated,
  generateReminders,
  processQueue,
} from '../modules/notifications/service.js';

const app = createApp();
const adminEmail = 'admin-test@tatanga.eu';
const employeeEmail = 'employee-test@tatanga.eu';
const password = 'TestPass2026';

let adminToken = '';
let employeeToken = '';
let employeeId = 0;
let serviceId = 0;
let clientWithEmailId = 0;
let clientNoEmailId = 0;

async function login(email: string): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return res.body.accessToken as string;
}

beforeAll(async () => {
  adminToken = await login(adminEmail);
  employeeToken = await login(employeeEmail);

  const meEmp = await request(app)
    .get('/api/auth/me')
    .set('Authorization', `Bearer ${employeeToken}`);
  employeeId = meEmp.body.user.id as number;

  // Usługa testowa.
  const svc = await prisma.service.upsert({
    where: { id: 9990 },
    update: {},
    create: {
      id: 9990,
      name: 'Notif Test Service',
      durationMinutes: 30,
      price: '50.00',
      category: 'Test',
      active: true,
    },
  });
  serviceId = svc.id;

  // Specjalizacja employee → serwis.
  await prisma.employeeService.upsert({
    where: { userId_serviceId: { userId: employeeId, serviceId } },
    update: {},
    create: { userId: employeeId, serviceId },
  });

  // Grafik pracownika (Pn–Nd 08:00–22:00) — żeby walidacja nie ostrzegała.
  for (let weekday = 0; weekday <= 6; weekday += 1) {
    await prisma.schedule.upsert({
      where: { id: 99000 + weekday },
      update: {},
      create: {
        id: 99000 + weekday,
        userId: employeeId,
        weekday,
        startTime: '08:00',
        endTime: '22:00',
      },
    });
  }

  const cWithEmail = await prisma.client.upsert({
    where: { phone: '+48710710710' },
    update: { firstName: 'Notif', lastName: 'WithEmail', email: 'notif-with-email@example.com', anonymizedAt: null, locale: 'PL' },
    create: {
      firstName: 'Notif',
      lastName: 'WithEmail',
      phone: '+48710710710',
      email: 'notif-with-email@example.com',
      rodoConsent: true,
      rodoConsentAt: new Date(),
      searchKey: 'notif withemail notif-with-email@example.com',
      locale: 'PL',
    },
  });
  clientWithEmailId = cWithEmail.id;

  const cNoEmail = await prisma.client.upsert({
    where: { phone: '+48710710711' },
    update: { firstName: 'Notif', lastName: 'NoEmail', email: null, anonymizedAt: null, locale: 'EN' },
    create: {
      firstName: 'Notif',
      lastName: 'NoEmail',
      phone: '+48710710711',
      email: null,
      rodoConsent: true,
      rodoConsentAt: new Date(),
      searchKey: 'notif noemail',
      locale: 'EN',
    },
  });
  clientNoEmailId = cNoEmail.id;
});

describe('GET /api/notifications/providers', () => {
  it('zwraca status providerów (admin)', async () => {
    const res = await request(app)
      .get('/api/notifications/providers')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.sms.provider).toBe('mock');
    expect(res.body.sms.active).toBe(false);
    expect(res.body.sms.pricingNotePl).toContain('0,17');
    expect(res.body.sms.pricingNotePl).toContain('49');
    expect(res.body.email.provider).toBeDefined();
  });

  it('blokuje non-admin (403)', async () => {
    const res = await request(app)
      .get('/api/notifications/providers')
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(403);
  });

  it('blokuje brak tokenu (401)', async () => {
    const res = await request(app).get('/api/notifications/providers');
    expect(res.status).toBe(401);
  });
});

describe('Enqueue + processQueue (mock provider)', () => {
  async function createTestAppointment(clientId: number): Promise<number> {
    // 14 dni w przyszłość, 10:00 lokalnie — bezpiecznie poza past i lead-time.
    const startAt = new Date();
    startAt.setDate(startAt.getDate() + 14);
    startAt.setHours(10, 0, 0, 0);
    const endAt = new Date(startAt.getTime() + 30 * 60_000);

    const apt = await prisma.appointment.create({
      data: {
        clientId,
        employeeId,
        startAt,
        endAt,
        status: 'BOOKED',
        source: 'STAFF',
        totalDuration: 30,
        totalPrice: '50.00',
        services: {
          create: [
            { serviceId, durationMinutes: 30, price: '50.00', order: 0 },
          ],
        },
      },
    });
    return apt.id;
  }

  it('BOOKING_CONFIRMATION generuje SMS + EMAIL gdy klient ma email', async () => {
    const aptId = await createTestAppointment(clientWithEmailId);
    await enqueueBookingCreated({ appointmentId: aptId, source: 'STAFF' });

    const notifs = await prisma.notification.findMany({
      where: { appointmentId: aptId, type: 'BOOKING_CONFIRMATION' },
    });
    expect(notifs).toHaveLength(2);
    const channels = notifs.map((n) => n.channel).sort();
    expect(channels).toEqual(['EMAIL', 'SMS']);
    expect(notifs.every((n) => n.status === 'PENDING')).toBe(true);
  });

  it('BOOKING_CONFIRMATION generuje TYLKO SMS gdy klient bez emaila', async () => {
    const aptId = await createTestAppointment(clientNoEmailId);
    await enqueueBookingCreated({ appointmentId: aptId, source: 'STAFF' });

    const notifs = await prisma.notification.findMany({
      where: { appointmentId: aptId, type: 'BOOKING_CONFIRMATION' },
    });
    expect(notifs).toHaveLength(1);
    expect(notifs[0]?.channel).toBe('SMS');
    // Locale=EN — payload powinien mieć angielską treść SMS.
    const payload = JSON.parse(notifs[0]?.payload ?? '{}');
    expect(payload.text).toContain('Beauty Studio');
    expect(payload.text).toContain('confirmed');
  });

  it('STAFF_NEW_BOOKING tworzy in-app dla pracownika + ADMIN/RECEPTION', async () => {
    const aptId = await createTestAppointment(clientWithEmailId);
    await enqueueBookingCreated({ appointmentId: aptId, source: 'PUBLIC' });

    const inApp = await prisma.notification.findMany({
      where: { appointmentId: aptId, type: 'STAFF_NEW_BOOKING' },
    });
    // Pracownik wizyty + admin + reception (z fixture'ów).
    expect(inApp.length).toBeGreaterThanOrEqual(3);
    expect(inApp.every((n) => n.channel === 'IN_APP')).toBe(true);
    expect(inApp.every((n) => n.status === 'SENT')).toBe(true);
    // userId musi być ustawiony dla każdego adresata.
    expect(inApp.every((n) => typeof n.userId === 'number')).toBe(true);
  });

  it('CANCELLATION przez staff → tylko klient, bez STAFF_CANCELLATION', async () => {
    const aptId = await createTestAppointment(clientWithEmailId);
    await enqueueAppointmentCancelled({ appointmentId: aptId, source: 'STAFF' });

    const cancelClient = await prisma.notification.findMany({
      where: { appointmentId: aptId, type: 'CANCELLATION' },
    });
    expect(cancelClient.length).toBe(2); // SMS + email (klient ma email)

    const cancelStaff = await prisma.notification.findMany({
      where: { appointmentId: aptId, type: 'STAFF_CANCELLATION' },
    });
    expect(cancelStaff.length).toBe(0);
  });

  it('CANCELLATION przez portal → klient + STAFF_CANCELLATION', async () => {
    const aptId = await createTestAppointment(clientWithEmailId);
    await enqueueAppointmentCancelled({ appointmentId: aptId, source: 'PUBLIC' });

    const cancelStaff = await prisma.notification.findMany({
      where: { appointmentId: aptId, type: 'STAFF_CANCELLATION' },
    });
    expect(cancelStaff.length).toBeGreaterThanOrEqual(3);
  });

  it('RESCHEDULED przez portal → klient + STAFF_RESCHEDULED', async () => {
    const aptId = await createTestAppointment(clientWithEmailId);
    await enqueueAppointmentRescheduled({ appointmentId: aptId, source: 'PUBLIC' });

    const reClient = await prisma.notification.findMany({
      where: { appointmentId: aptId, type: 'RESCHEDULED' },
    });
    expect(reClient.length).toBe(2); // SMS + email

    const reStaff = await prisma.notification.findMany({
      where: { appointmentId: aptId, type: 'STAFF_RESCHEDULED' },
    });
    expect(reStaff.length).toBeGreaterThanOrEqual(3);
  });

  it('processQueue oznacza pending SMS/EMAIL jako SENT (mock)', async () => {
    const aptId = await createTestAppointment(clientWithEmailId);
    await enqueueBookingCreated({ appointmentId: aptId, source: 'STAFF' });

    const before = await prisma.notification.count({
      where: { appointmentId: aptId, status: 'PENDING' },
    });
    expect(before).toBeGreaterThan(0);

    const result = await processQueue();
    expect(result.processed).toBeGreaterThan(0);
    // Mock provider zawsze sukces — wszystkie wynikowe = SENT.
    expect(result.failed).toBe(0);

    const stillPending = await prisma.notification.findMany({
      where: { appointmentId: aptId, status: 'PENDING' },
    });
    expect(stillPending.length).toBe(0);
  });

  it('zanonimizowany klient → nie generuje notyfikacji do klienta', async () => {
    const c = await prisma.client.create({
      data: {
        firstName: 'ANON',
        lastName: null,
        phone: '+48710710712',
        rodoConsent: true,
        rodoConsentAt: new Date(),
        anonymizedAt: new Date(),
        searchKey: 'anon',
      },
    });
    const aptId = await createTestAppointment(c.id);
    await enqueueBookingCreated({ appointmentId: aptId, source: 'STAFF' });

    const clientChannels = await prisma.notification.findMany({
      where: {
        appointmentId: aptId,
        channel: { in: ['SMS', 'EMAIL'] },
      },
    });
    expect(clientChannels.length).toBe(0);
    // STAFF_NEW_BOOKING nadal się generuje (pracownik musi wiedzieć).
    const staff = await prisma.notification.findMany({
      where: { appointmentId: aptId, type: 'STAFF_NEW_BOOKING' },
    });
    expect(staff.length).toBeGreaterThan(0);
  });
});

describe('REMINDER_24H', () => {
  it('generuje reminder dla wizyt jutrzejszych, idempotentnie', async () => {
    // Wizyta jutro o 14:00 lokalnie.
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(14, 0, 0, 0);

    const apt = await prisma.appointment.create({
      data: {
        clientId: clientWithEmailId,
        employeeId,
        startAt: tomorrow,
        endAt: new Date(tomorrow.getTime() + 30 * 60_000),
        status: 'BOOKED',
        source: 'STAFF',
        totalDuration: 30,
        totalPrice: '50.00',
        services: {
          create: [{ serviceId, durationMinutes: 30, price: '50.00', order: 0 }],
        },
      },
    });

    const r1 = await generateReminders();
    expect(r1.created).toBeGreaterThanOrEqual(1);

    // Drugie uruchomienie tego samego dnia — pomija.
    const r2 = await generateReminders();
    expect(r2.created).toBe(0);

    const reminders = await prisma.notification.findMany({
      where: { appointmentId: apt.id, type: 'REMINDER_24H' },
    });
    expect(reminders.length).toBeGreaterThanOrEqual(1);
  });
});

describe('In-app — list + mark-as-read', () => {
  it('GET /api/notifications/in-app zwraca własne in-app + unreadCount', async () => {
    const res = await request(app)
      .get('/api/notifications/in-app')
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.items)).toBe(true);
    expect(typeof res.body.unreadCount).toBe('number');
    // Pracownik powinien mieć już kilka in-app z testów wyżej.
    expect(res.body.items.length).toBeGreaterThan(0);
    expect(res.body.items.every((it: { channel: string }) => it.channel === 'IN_APP')).toBe(true);
  });

  it('POST /in-app/:id/read oznacza powiadomienie jako przeczytane', async () => {
    const list = await request(app)
      .get('/api/notifications/in-app?unreadOnly=true')
      .set('Authorization', `Bearer ${employeeToken}`);
    const first = list.body.items[0];
    if (!first) return; // brak nieprzeczytanych — pomijamy

    const res = await request(app)
      .post(`/api/notifications/in-app/${first.id}/read`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    expect(res.body.read).toBe(true);
  });

  it('POST /in-app/read-all czyści wszystkie nieprzeczytane', async () => {
    const res = await request(app)
      .post('/api/notifications/in-app/read-all')
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    expect(typeof res.body.updated).toBe('number');

    const after = await request(app)
      .get('/api/notifications/in-app?unreadOnly=true')
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(after.body.unreadCount).toBe(0);
  });

  it('nie można czytać cudzego in-app (403)', async () => {
    // Znajdujemy in-app adresowany do admina (nie do employee).
    const adminInApp = await prisma.notification.findFirst({
      where: {
        channel: 'IN_APP',
        userId: { not: employeeId },
      },
    });
    if (!adminInApp) return;

    const res = await request(app)
      .post(`/api/notifications/in-app/${adminInApp.id}/read`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(403);
  });
});
