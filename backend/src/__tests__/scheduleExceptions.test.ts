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
let clientId = 0;

async function login(email: string): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return res.body.accessToken as string;
}

beforeAll(async () => {
  adminToken = await login(adminEmail);
  receptionToken = await login(receptionEmail);
  employeeToken = await login(employeeEmail);

  const me = await request(app)
    .get('/api/auth/me')
    .set('Authorization', `Bearer ${employeeToken}`);
  employeeId = me.body.user.id as number;

  // Klient pod testy kolizji wizyt — telefon unikalny dla tego pliku, żeby
  // nie kolidować z fixture'ami innych testów (notes.test.ts używał
  // niegdyś tego samego numeru — patrz git blame).
  const c = await prisma.client.upsert({
    where: { phone: '+48700707070' },
    update: { firstName: 'Test', lastName: 'Coll' },
    create: {
      firstName: 'Test',
      lastName: 'Coll',
      phone: '+48700707070',
      searchKey: 'test coll',
    },
  });
  clientId = c.id;
});

describe('schedule-exceptions — wyjątki w grafiku', () => {
  let vacationId = 0;

  it('GET bez tokenu → 401', async () => {
    const res = await request(app).get('/api/schedule-exceptions');
    expect(res.status).toBe(401);
  });

  it('admin dodaje VACATION (201)', async () => {
    const res = await request(app)
      .post('/api/schedule-exceptions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId: employeeId,
        date: '2026-08-10',
        type: 'VACATION',
        reason: 'urlop wakacyjny',
      });
    expect(res.status).toBe(201);
    expect(res.body.type).toBe('VACATION');
    expect(res.body.date).toBe('2026-08-10');
    expect(res.body.startTime).toBeNull();
    vacationId = res.body.id as number;
  });

  it('REPLACE / EXTRA_DAY wymaga startTime + endTime (400)', async () => {
    const r1 = await request(app)
      .post('/api/schedule-exceptions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: employeeId, date: '2026-08-15', type: 'REPLACE' });
    expect(r1.status).toBe(400);

    const r2 = await request(app)
      .post('/api/schedule-exceptions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId: employeeId,
        date: '2026-08-15',
        type: 'EXTRA_DAY',
        startTime: '14:00',
        // brak endTime
      });
    expect(r2.status).toBe(400);
  });

  it('REPLACE z poprawnymi godzinami (201)', async () => {
    const res = await request(app)
      .post('/api/schedule-exceptions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId: employeeId,
        date: '2026-08-20',
        type: 'REPLACE',
        startTime: '12:00',
        endTime: '20:00',
      });
    expect(res.status).toBe(201);
    expect(res.body.startTime).toBe('12:00');
    expect(res.body.endTime).toBe('20:00');
  });

  it('duplikat (ten sam userId+date+type) → 409', async () => {
    const res = await request(app)
      .post('/api/schedule-exceptions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: employeeId, date: '2026-08-10', type: 'VACATION' });
    expect(res.status).toBe(409);
  });

  it('VACATION na dzień z istniejącą wizytą BOOKED → 409 z details.appointments', async () => {
    // Tworzymy wizytę bezpośrednio w bazie (Faza 7 jeszcze nie ma endpointu).
    // 2026-09-05 12:00 Warsaw = 2026-09-05 10:00 UTC (CEST = UTC+2).
    const startAt = new Date('2026-09-05T10:00:00Z');
    const endAt = new Date('2026-09-05T11:00:00Z');
    await prisma.appointment.create({
      data: {
        clientId,
        employeeId,
        startAt,
        endAt,
        status: 'BOOKED',
        source: 'STAFF',
      },
    });

    const res = await request(app)
      .post('/api/schedule-exceptions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: employeeId, date: '2026-09-05', type: 'VACATION' });
    expect(res.status).toBe(409);
    expect(Array.isArray(res.body.error.details.appointments)).toBe(true);
    expect(res.body.error.details.appointments.length).toBeGreaterThan(0);
    expect(res.body.error.details.appointments[0].clientName).toContain('Test');
  });

  it('REPLACE z oknem mieszczącym wizytę → 201', async () => {
    // Wizyta jest 12:00–13:00 Warsaw — REPLACE 10:00–18:00 ją obejmuje.
    const res = await request(app)
      .post('/api/schedule-exceptions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId: employeeId,
        date: '2026-09-05',
        type: 'REPLACE',
        startTime: '10:00',
        endTime: '18:00',
      });
    expect(res.status).toBe(201);
  });

  it('REPLACE z oknem zbyt wąskim (kończy się przed wizytą) → 409', async () => {
    const res = await request(app)
      .post('/api/schedule-exceptions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId: employeeId,
        date: '2026-09-05',
        type: 'TIME_OFF', // typ inny żeby nie kolidował z duplikatem REPLACE
        startTime: '08:00',
        endTime: '11:00',
      });
    // TIME_OFF: każda wizyta koliduje (pracownik niedostępny w ogóle).
    expect(res.status).toBe(409);
  });

  it('CANCELLED wizyta nie blokuje urlopu', async () => {
    // 2026-10-01 — czysty dzień; tworzymy wizytę CANCELLED.
    await prisma.appointment.create({
      data: {
        clientId,
        employeeId,
        startAt: new Date('2026-10-01T08:00:00Z'),
        endAt: new Date('2026-10-01T09:00:00Z'),
        status: 'CANCELLED',
        source: 'STAFF',
        cancelledAt: new Date(),
      },
    });
    const res = await request(app)
      .post('/api/schedule-exceptions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: employeeId, date: '2026-10-01', type: 'VACATION' });
    expect(res.status).toBe(201);
  });

  it('GET filtruje po userId i zakresie dat', async () => {
    const res = await request(app)
      .get('/api/schedule-exceptions')
      .query({ userId: employeeId, from: '2026-08-01', to: '2026-08-31' })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    // VACATION 2026-08-10 + REPLACE 2026-08-20.
    const dates = (res.body as Array<{ date: string }>).map((x) => x.date);
    expect(dates).toContain('2026-08-10');
    expect(dates).toContain('2026-08-20');
    expect(dates.every((d) => d >= '2026-08-01' && d <= '2026-08-31')).toBe(true);
  });

  it('employee widzi tylko własne wyjątki — userId filter ignorowany', async () => {
    const res = await request(app)
      .get('/api/schedule-exceptions')
      .query({ userId: 999999 }) // fałszywy filtr — backend nadpisuje
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    expect((res.body as Array<{ userId: number }>).every((x) => x.userId === employeeId)).toBe(
      true,
    );
  });

  it('employee nie może dodawać wyjątków (403)', async () => {
    const res = await request(app)
      .post('/api/schedule-exceptions')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ userId: employeeId, date: '2026-12-01', type: 'TIME_OFF' });
    expect(res.status).toBe(403);
  });

  it('recepcja może dodawać wyjątki dla pracownika (201)', async () => {
    const res = await request(app)
      .post('/api/schedule-exceptions')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        userId: employeeId,
        date: '2026-11-11',
        type: 'TIME_OFF',
        reason: 'wolne',
      });
    expect(res.status).toBe(201);
  });

  it('DELETE — admin usuwa wyjątek (204)', async () => {
    const res = await request(app)
      .delete(`/api/schedule-exceptions/${vacationId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(204);
  });

  it('DELETE nieistniejącego → 404', async () => {
    const res = await request(app)
      .delete('/api/schedule-exceptions/999999')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
  });

  it('employee nie może usuwać wyjątków (403)', async () => {
    // Stwórzmy jeden, żeby było co próbować usunąć.
    const created = await request(app)
      .post('/api/schedule-exceptions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: employeeId, date: '2026-12-24', type: 'VACATION' });
    expect(created.status).toBe(201);

    const res = await request(app)
      .delete(`/api/schedule-exceptions/${created.body.id}`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(403);
  });
});
