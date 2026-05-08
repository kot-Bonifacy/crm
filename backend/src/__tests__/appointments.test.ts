import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { prisma } from '../infra/prisma.js';

const app = createApp();
const adminEmail = 'admin-test@tatanga.eu';
const receptionEmail = 'reception-test@tatanga.eu';
const employeeEmail = 'employee-test@tatanga.eu';
const password = 'TestPass2026';

let adminToken = '';
let receptionToken = '';
let employeeToken = '';
let employeeId = 0;
let otherEmployeeId = 0;
let clientId = 0;
let serviceShortId = 0; // 30 min
let serviceLongId = 0; // 60 min
let serviceForeignId = 0; // usługa, której pracownik NIE oferuje

async function login(email: string): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return res.body.accessToken as string;
}

/**
 * Wybiera dzień (środa) najbliższego pełnego tygodnia w przyszłości,
 * żeby grafik (weekday=3, godziny 09:00–17:00) na pewno objął wizytę,
 * a `startAt` był w przyszłości (uniknięcie warninga PAST_DATETIME).
 */
function nextWednesdayISO(): string {
  const d = new Date();
  d.setDate(d.getDate() + ((10 - d.getDay()) % 7) + 7); // co najmniej tydzień naprzód
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

beforeAll(async () => {
  adminToken = await login(adminEmail);
  receptionToken = await login(receptionEmail);
  employeeToken = await login(employeeEmail);

  const me = await request(app)
    .get('/api/auth/me')
    .set('Authorization', `Bearer ${employeeToken}`);
  employeeId = me.body.user.id as number;

  // Drugi pracownik — bookable, do testów RBAC (kalendarze cudze).
  const other = await prisma.user.upsert({
    where: { email: 'apt-other@tatanga.eu' },
    update: { bookable: true },
    create: {
      email: 'apt-other@tatanga.eu',
      passwordHash: 'x',
      firstName: 'Other',
      lastName: 'Apt',
      role: 'EMPLOYEE',
      active: true,
      bookable: true,
    },
  });
  otherEmployeeId = other.id;

  // Klient testowy.
  const c = await prisma.client.upsert({
    where: { phone: '+48800800800' },
    update: {},
    create: {
      firstName: 'Apt',
      lastName: 'Klient',
      phone: '+48800800800',
      searchKey: 'apt klient',
    },
  });
  clientId = c.id;

  // Usługi.
  const sShort = await prisma.service.upsert({
    where: { id: 90001 },
    update: {},
    create: {
      id: 90001,
      name: 'Strzyżenie 30',
      durationMinutes: 30,
      price: '50.00',
      category: 'Fryzjer',
    },
  });
  serviceShortId = sShort.id;

  const sLong = await prisma.service.upsert({
    where: { id: 90002 },
    update: {},
    create: {
      id: 90002,
      name: 'Farbowanie 60',
      durationMinutes: 60,
      price: '180.00',
      category: 'Fryzjer',
    },
  });
  serviceLongId = sLong.id;

  const sForeign = await prisma.service.upsert({
    where: { id: 90003 },
    update: {},
    create: {
      id: 90003,
      name: 'Manicure',
      durationMinutes: 45,
      price: '90.00',
      category: 'Kosmetyka',
    },
  });
  serviceForeignId = sForeign.id;

  // Pracownik EMPLOYEE musi być bookable, żeby walidacja nie generowała warninga.
  await prisma.user.update({
    where: { id: employeeId },
    data: { bookable: true },
  });

  // Specjalizacje pracownika: Strzyżenie + Farbowanie (Manicure NIE).
  await prisma.employeeService.upsert({
    where: { userId_serviceId: { userId: employeeId, serviceId: serviceShortId } },
    update: {},
    create: { userId: employeeId, serviceId: serviceShortId },
  });
  await prisma.employeeService.upsert({
    where: { userId_serviceId: { userId: employeeId, serviceId: serviceLongId } },
    update: {},
    create: { userId: employeeId, serviceId: serviceLongId },
  });

  // Grafik pracownika: środa 09:00–17:00 (weekday=3).
  await prisma.schedule.deleteMany({ where: { userId: employeeId } });
  await prisma.schedule.create({
    data: { userId: employeeId, weekday: 3, startTime: '09:00', endTime: '17:00' },
  });

  // Grafik drugiego pracownika: środa 09:00–17:00.
  await prisma.schedule.deleteMany({ where: { userId: otherEmployeeId } });
  await prisma.schedule.create({
    data: { userId: otherEmployeeId, weekday: 3, startTime: '09:00', endTime: '17:00' },
  });
});

describe('appointments — kalendarz wizyt', () => {
  let createdId = 0;
  const wedISO = nextWednesdayISO();

  it('POST bez tokenu → 401', async () => {
    const res = await request(app).post('/api/appointments').send({});
    expect(res.status).toBe(401);
  });

  it('recepcja tworzy wizytę z dwiema usługami (201)', async () => {
    const res = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        clientId,
        employeeId,
        startAt: `${wedISO}T10:00:00+02:00`,
        services: [{ serviceId: serviceShortId }, { serviceId: serviceLongId }],
      });
    expect(res.status).toBe(201);
    expect(res.body.totalDuration).toBe(90);
    expect(res.body.totalPrice).toBe('230.00');
    expect(res.body.services).toHaveLength(2);
    expect(res.body.source).toBe('STAFF');
    expect(res.body.status).toBe('BOOKED');
    expect(new Date(res.body.endAt).getTime() - new Date(res.body.startAt).getTime()).toBe(
      90 * 60 * 1000,
    );
    createdId = res.body.id as number;
  });

  it('GET /:id zwraca tę wizytę z relacjami', async () => {
    const res = await request(app)
      .get(`/api/appointments/${createdId}`)
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(200);
    expect(res.body.client.id).toBe(clientId);
    expect(res.body.employee.id).toBe(employeeId);
    expect(res.body.services[0].name).toBeDefined();
  });

  it('GET / lista filtruje po employeeId i zakresie dni', async () => {
    const res = await request(app)
      .get(`/api/appointments?employeeId=${employeeId}&from=${wedISO}&to=${wedISO}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.find((a: { id: number }) => a.id === createdId)).toBeDefined();
  });

  it('kolizja czasowa bez force → 409 z details.warnings (OVERLAP)', async () => {
    const res = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        clientId,
        employeeId,
        startAt: `${wedISO}T10:30:00+02:00`,
        services: [{ serviceId: serviceShortId }],
      });
    expect(res.status).toBe(409);
    const codes = (res.body.error.details.warnings as Array<{ code: string }>).map(
      (w) => w.code,
    );
    expect(codes).toContain('OVERLAP');
  });

  it('force=true pomija ostrzeżenia i tworzy mimo kolizji (201)', async () => {
    const res = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        clientId,
        employeeId,
        startAt: `${wedISO}T10:30:00+02:00`,
        services: [{ serviceId: serviceShortId }],
        force: true,
      });
    expect(res.status).toBe(201);

    // Cleanup nadkładki, żeby kolejne testy nie cierpiały na podwójne rezerwacje.
    await prisma.appointment.delete({ where: { id: res.body.id as number } });
  });

  it('OUT_OF_SCHEDULE: wizyta o 22:00 (poza grafikiem 09:00-17:00) → 409', async () => {
    const res = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        clientId,
        employeeId,
        startAt: `${wedISO}T22:00:00+02:00`,
        services: [{ serviceId: serviceShortId }],
      });
    expect(res.status).toBe(409);
    const codes = (res.body.error.details.warnings as Array<{ code: string }>).map(
      (w) => w.code,
    );
    expect(codes).toContain('OUT_OF_SCHEDULE');
  });

  it('SERVICE_NOT_OFFERED: pracownik nie ma usługi w specjalizacjach → 409', async () => {
    const res = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        clientId,
        employeeId,
        startAt: `${wedISO}T13:00:00+02:00`,
        services: [{ serviceId: serviceForeignId }],
      });
    expect(res.status).toBe(409);
    const codes = (res.body.error.details.warnings as Array<{ code: string }>).map(
      (w) => w.code,
    );
    expect(codes).toContain('SERVICE_NOT_OFFERED');
  });

  it('PATCH /:id przekłada wizytę o godzinę bez kolizji (200)', async () => {
    const res = await request(app)
      .patch(`/api/appointments/${createdId}`)
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        startAt: `${wedISO}T13:00:00+02:00`,
      });
    expect(res.status).toBe(200);
    expect(res.body.startAt).toMatch(`${wedISO}T1`);
  });

  it('PATCH zmiana statusu na CONFIRMED (200)', async () => {
    const res = await request(app)
      .patch(`/api/appointments/${createdId}`)
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({ status: 'CONFIRMED' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('CONFIRMED');
  });

  it('EMPLOYEE może oznaczyć COMPLETED swoją wizytę (200)', async () => {
    const res = await request(app)
      .post(`/api/appointments/${createdId}/complete`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('COMPLETED');
  });

  it('PATCH na wizycie w stanie terminalnym → 409', async () => {
    const res = await request(app)
      .patch(`/api/appointments/${createdId}`)
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({ startAt: `${wedISO}T15:00:00+02:00` });
    expect(res.status).toBe(409);
  });

  it('EMPLOYEE nie może zakończyć cudzej wizyty (403)', async () => {
    // Tworzymy wizytę dla otherEmployeeId.
    const created = await prisma.appointment.create({
      data: {
        clientId,
        employeeId: otherEmployeeId,
        startAt: new Date(`${wedISO}T11:00:00+02:00`),
        endAt: new Date(`${wedISO}T11:30:00+02:00`),
        status: 'BOOKED',
        source: 'STAFF',
        totalPrice: '50.00',
        totalDuration: 30,
      },
    });

    const res = await request(app)
      .post(`/api/appointments/${created.id}/complete`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(403);

    // Recepcja może (200) — kontrola bramki.
    const ok = await request(app)
      .post(`/api/appointments/${created.id}/complete`)
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('COMPLETED');
  });

  it('cancel zapisuje cancelledAt i reason (200)', async () => {
    const created = await prisma.appointment.create({
      data: {
        clientId,
        employeeId,
        startAt: new Date(`${wedISO}T15:30:00+02:00`),
        endAt: new Date(`${wedISO}T16:00:00+02:00`),
        status: 'BOOKED',
        source: 'STAFF',
        totalPrice: '50.00',
        totalDuration: 30,
      },
    });

    const res = await request(app)
      .post(`/api/appointments/${created.id}/cancel`)
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({ reason: 'klient nie może' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('CANCELLED');
    expect(res.body.cancelledReason).toBe('klient nie może');
    expect(res.body.cancelledAt).not.toBeNull();
  });

  it('EMPLOYEE w GET / widzi tylko własne wizyty', async () => {
    const res = await request(app)
      .get('/api/appointments')
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    const items = res.body as Array<{ employeeId: number }>;
    expect(items.every((a) => a.employeeId === employeeId)).toBe(true);
  });

  it('EMPLOYEE nie może utworzyć wizyty dla innego pracownika (403)', async () => {
    const res = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({
        clientId,
        employeeId: otherEmployeeId,
        startAt: `${wedISO}T14:00:00+02:00`,
        services: [{ serviceId: serviceShortId }],
      });
    expect(res.status).toBe(403);
  });

  it('zanonimizowany klient → 409 przy tworzeniu wizyty', async () => {
    const anon = await prisma.client.create({
      data: {
        firstName: 'ANONIM',
        lastName: null,
        phone: `ANON_TEST_${Date.now()}`,
        anonymizedAt: new Date(),
        searchKey: 'anonim',
      },
    });
    const res = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        clientId: anon.id,
        employeeId,
        startAt: `${wedISO}T14:00:00+02:00`,
        services: [{ serviceId: serviceShortId }],
      });
    expect(res.status).toBe(409);
  });

  it('walidacja zod: pusta lista usług → 400', async () => {
    const res = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({ clientId, employeeId, startAt: `${wedISO}T14:00:00+02:00`, services: [] });
    expect(res.status).toBe(400);
  });
});
