import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { prisma } from '../infra/prisma.js';

/**
 * Faza 19 — zatwierdzanie zaległych wizyt.
 *
 * Pokrywa:
 *   - complete() z walidacją OVERDUE_COMPLETION_DAYS (30 dni) i ADMIN force,
 *   - uncomplete() z RBAC autor/ADMIN + okno UNCOMPLETE_WINDOW_HOURS (24h),
 *   - rollback karty lojalnościowej (decrement visitsCount + totalSpent),
 *   - GET /appointments/overdue scope per rola,
 *   - GET /appointments/overdue/count.
 *
 * Wizyty starsze / zaległe tworzymy bezpośrednio przez prisma — bypassujemy
 * walidację biznesową create() (i tak by się wywaliła na OUT_OF_SCHEDULE
 * dla daty 30 dni temu z grafikiem pn-pt obecnego tygodnia). Dla create()
 * sprawdzamy tylko że complete() reaguje poprawnie.
 */

const app = createApp();
const adminEmail = 'admin-test@tatanga.eu';
const receptionEmail = 'reception-test@tatanga.eu';
const employeeEmail = 'employee-test@tatanga.eu';
const password = 'TestPass2026';

let adminToken = '';
let receptionToken = '';
let employeeToken = '';
let employeeId = 0;
let adminId = 0;
let otherEmployeeId = 0;
let clientId = 0;
let serviceId = 0;

async function login(email: string): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return res.body.accessToken as string;
}

async function meId(token: string): Promise<number> {
  const me = await request(app)
    .get('/api/auth/me')
    .set('Authorization', `Bearer ${token}`);
  return me.body.user.id as number;
}

beforeAll(async () => {
  adminToken = await login(adminEmail);
  receptionToken = await login(receptionEmail);
  employeeToken = await login(employeeEmail);
  adminId = await meId(adminToken);
  employeeId = await meId(employeeToken);

  const other = await prisma.user.upsert({
    where: { email: 'phase19-other@tatanga.eu' },
    update: { bookable: true, active: true },
    create: {
      email: 'phase19-other@tatanga.eu',
      passwordHash: 'x',
      firstName: 'Other',
      lastName: 'Phase19',
      role: 'EMPLOYEE',
      active: true,
      bookable: true,
    },
  });
  otherEmployeeId = other.id;

  const c = await prisma.client.upsert({
    where: { phone: '+48700700700' },
    update: { anonymizedAt: null, firstName: 'Phase19', lastName: 'Klient' },
    create: {
      firstName: 'Phase19',
      lastName: 'Klient',
      phone: '+48700700700',
      searchKey: 'phase19 klient',
    },
  });
  clientId = c.id;

  const s = await prisma.service.upsert({
    where: { id: 99019 },
    update: {},
    create: {
      id: 99019,
      name: 'Faza19 Usługa',
      durationMinutes: 30,
      price: '100.00',
      category: 'Test',
    },
  });
  serviceId = s.id;

  await prisma.user.update({ where: { id: employeeId }, data: { bookable: true } });
  await prisma.employeeService.upsert({
    where: { userId_serviceId: { userId: employeeId, serviceId } },
    update: {},
    create: { userId: employeeId, serviceId },
  });
  await prisma.employeeService.upsert({
    where: { userId_serviceId: { userId: otherEmployeeId, serviceId } },
    update: {},
    create: { userId: otherEmployeeId, serviceId },
  });
});

beforeEach(async () => {
  // Czyścimy wizyty NASZEGO testowego klienta i przypisane do naszych
  // pracowników. test.db jest fizycznie współdzielony przez wszystkie pliki
  // testów w singleFork — globalny `deleteMany({})` kasowałby wizyty
  // utworzone przez notes.test.ts/commissions.test.ts (powodowało 23 false-fails).
  await prisma.appointment.deleteMany({
    where: {
      OR: [
        { clientId },
        { employeeId: { in: [employeeId, otherEmployeeId, adminId] } },
      ],
    },
  });
  await prisma.loyaltyCard.deleteMany({ where: { clientId } });
});

async function createAppointment({
  ageDays,
  employeeUserId = employeeId,
  status = 'CONFIRMED' as const,
}: {
  ageDays: number;
  employeeUserId?: number;
  status?: 'BOOKED' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
}): Promise<{ id: number }> {
  const start = new Date(Date.now() - ageDays * 86_400_000);
  const end = new Date(start.getTime() + 30 * 60_000);
  const apt = await prisma.appointment.create({
    data: {
      clientId,
      employeeId: employeeUserId,
      startAt: start,
      endAt: end,
      status,
      source: 'STAFF',
      totalPrice: '100.00',
      totalDuration: 30,
      services: {
        create: [
          {
            serviceId,
            durationMinutes: 30,
            price: '100.00',
            order: 0,
          },
        ],
      },
    },
  });
  return apt;
}

describe('Faza 19 — complete() z walidacją zaległości', () => {
  it('wizyta 1 dzień stara: EMPLOYEE może zakończyć (200) + completedAt/completedById', async () => {
    const apt = await createAppointment({ ageDays: 1 });
    const res = await request(app)
      .post(`/api/appointments/${apt.id}/complete`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('COMPLETED');
    expect(res.body.completedAt).not.toBeNull();
    expect(res.body.completedById).toBe(employeeId);
  });

  it('wizyta 1 dzień stara: zatwierdzenie inkrementuje kartę lojalnościową', async () => {
    const apt = await createAppointment({ ageDays: 1 });
    const res = await request(app)
      .post(`/api/appointments/${apt.id}/complete`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    const card = await prisma.loyaltyCard.findUnique({ where: { clientId } });
    expect(card?.visitsCount).toBe(1);
    expect(card?.totalSpent.toFixed(2)).toBe('100.00');
  });

  it('wizyta 31 dni stara: EMPLOYEE → 409 OVERDUE_COMPLETION', async () => {
    const apt = await createAppointment({ ageDays: 31 });
    const res = await request(app)
      .post(`/api/appointments/${apt.id}/complete`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(409);
    expect(res.body.error.details.code).toBe('OVERDUE_COMPLETION');
    expect(res.body.error.details.ageInDays).toBeGreaterThanOrEqual(31);
    expect(res.body.error.details.threshold).toBe(30);
  });

  it('wizyta 31 dni stara: RECEPTION → 409 OVERDUE_COMPLETION', async () => {
    const apt = await createAppointment({ ageDays: 31 });
    const res = await request(app)
      .post(`/api/appointments/${apt.id}/complete`)
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(409);
    expect(res.body.error.details.code).toBe('OVERDUE_COMPLETION');
  });

  it('wizyta 31 dni stara: ADMIN bez force → 409', async () => {
    const apt = await createAppointment({ ageDays: 31 });
    const res = await request(app)
      .post(`/api/appointments/${apt.id}/complete`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(res.status).toBe(409);
    expect(res.body.error.details.code).toBe('OVERDUE_COMPLETION');
  });

  it('wizyta 31 dni stara: ADMIN z force=true → 200', async () => {
    const apt = await createAppointment({ ageDays: 31 });
    const res = await request(app)
      .post(`/api/appointments/${apt.id}/complete`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ force: true });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('COMPLETED');
    expect(res.body.completedById).toBe(adminId);
  });

  it('wizyta 29 dni stara: ADMIN bez force → 200 (próg jest > 30 dni, nie >=)', async () => {
    const apt = await createAppointment({ ageDays: 29 });
    const res = await request(app)
      .post(`/api/appointments/${apt.id}/complete`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
  });

  it('audit log zapisuje ageInDays, forced, overdue', async () => {
    const apt = await createAppointment({ ageDays: 31 });
    await request(app)
      .post(`/api/appointments/${apt.id}/complete`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ force: true });
    const log = await prisma.auditLog.findFirst({
      where: { action: 'appointment.complete', entityId: String(apt.id) },
      orderBy: { id: 'desc' },
    });
    expect(log).not.toBeNull();
    const meta = JSON.parse(log!.metadata ?? '{}');
    expect(meta.forced).toBe(true);
    expect(meta.overdue).toBe(true);
    expect(meta.ageInDays).toBeGreaterThanOrEqual(31);
  });
});

describe('Faza 19 — uncomplete() RBAC i okno czasowe', () => {
  it('autor w oknie 24h cofa COMPLETED → CONFIRMED + decrement karty', async () => {
    const apt = await createAppointment({ ageDays: 1 });
    // Najpierw zatwierdzamy.
    await request(app)
      .post(`/api/appointments/${apt.id}/complete`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .expect(200);
    // Karta po inkrementacji.
    const beforeCard = await prisma.loyaltyCard.findUnique({ where: { clientId } });
    expect(beforeCard?.visitsCount).toBe(1);

    const res = await request(app)
      .post(`/api/appointments/${apt.id}/uncomplete`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('CONFIRMED');
    expect(res.body.completedAt).toBeNull();
    expect(res.body.completedById).toBeNull();

    const afterCard = await prisma.loyaltyCard.findUnique({ where: { clientId } });
    expect(afterCard?.visitsCount).toBe(0);
    expect(afterCard?.totalSpent.toFixed(2)).toBe('0.00');
  });

  it('autor po 25h → 409 UNCOMPLETE_OUT_OF_WINDOW', async () => {
    const apt = await createAppointment({ ageDays: 1 });
    await request(app)
      .post(`/api/appointments/${apt.id}/complete`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .expect(200);
    // Cofamy completedAt o 25 godzin.
    await prisma.appointment.update({
      where: { id: apt.id },
      data: { completedAt: new Date(Date.now() - 25 * 3_600_000) },
    });

    const res = await request(app)
      .post(`/api/appointments/${apt.id}/uncomplete`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(409);
    expect(res.body.error.details.code).toBe('UNCOMPLETE_OUT_OF_WINDOW');
    expect(res.body.error.details.windowHours).toBe(24);
  });

  it('ADMIN po tygodniu → 200 (bez limitu czasowego)', async () => {
    const apt = await createAppointment({ ageDays: 7 });
    // Zatwierdza recepcja (żeby admin nie był autorem).
    await request(app)
      .post(`/api/appointments/${apt.id}/complete`)
      .set('Authorization', `Bearer ${receptionToken}`)
      .expect(200);
    // Cofamy completedAt o 8 dni.
    await prisma.appointment.update({
      where: { id: apt.id },
      data: { completedAt: new Date(Date.now() - 8 * 86_400_000) },
    });

    const res = await request(app)
      .post(`/api/appointments/${apt.id}/uncomplete`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('CONFIRMED');
  });

  it('inny pracownik (nie autor, nie ADMIN) → 403', async () => {
    const apt = await createAppointment({ ageDays: 1 });
    // Autor zatwierdzenia: employee.
    await request(app)
      .post(`/api/appointments/${apt.id}/complete`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .expect(200);

    // Próbujemy z innego konta EMPLOYEE — to konto „other" istnieje, ale nie
    // mamy do niego tokenu w tym teście. Symulujemy: zmieniamy completedById
    // na otherEmployeeId, żeby employeeToken stał się „obcy".
    await prisma.appointment.update({
      where: { id: apt.id },
      data: { completedById: otherEmployeeId },
    });
    const res = await request(app)
      .post(`/api/appointments/${apt.id}/uncomplete`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(403);
  });

  it('wizyta nie-COMPLETED → 409', async () => {
    const apt = await createAppointment({ ageDays: 1, status: 'CONFIRMED' });
    const res = await request(app)
      .post(`/api/appointments/${apt.id}/uncomplete`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(409);
  });

  it('podwójne uncomplete: drugi raz → 409 (status już CONFIRMED)', async () => {
    const apt = await createAppointment({ ageDays: 1 });
    await request(app)
      .post(`/api/appointments/${apt.id}/complete`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .expect(200);
    await request(app)
      .post(`/api/appointments/${apt.id}/uncomplete`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .expect(200);
    const res = await request(app)
      .post(`/api/appointments/${apt.id}/uncomplete`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(409);
  });

  it('audit log zawiera previousCompletedById i byAdmin', async () => {
    const apt = await createAppointment({ ageDays: 7 });
    await request(app)
      .post(`/api/appointments/${apt.id}/complete`)
      .set('Authorization', `Bearer ${receptionToken}`)
      .expect(200);
    await request(app)
      .post(`/api/appointments/${apt.id}/uncomplete`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const log = await prisma.auditLog.findFirst({
      where: { action: 'appointment.uncomplete', entityId: String(apt.id) },
      orderBy: { id: 'desc' },
    });
    expect(log).not.toBeNull();
    const meta = JSON.parse(log!.metadata ?? '{}');
    expect(meta.byAdmin).toBe(true);
    expect(meta.previousCompletedById).not.toBeNull();
  });
});

describe('Faza 19 — GET /appointments/overdue (lista i count)', () => {
  it('EMPLOYEE widzi tylko własne zaległe', async () => {
    // Zaległa wizyta employee.
    await createAppointment({ ageDays: 5, employeeUserId: employeeId });
    // Zaległa wizyta innego pracownika — employee NIE powinien jej widzieć.
    await createAppointment({ ageDays: 5, employeeUserId: otherEmployeeId });

    const res = await request(app)
      .get('/api/appointments/overdue')
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    const items = res.body as Array<{ employeeId: number }>;
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((a) => a.employeeId === employeeId)).toBe(true);
  });

  it('ADMIN widzi wszystkie zaległe (z obu pracowników)', async () => {
    await createAppointment({ ageDays: 5, employeeUserId: employeeId });
    await createAppointment({ ageDays: 5, employeeUserId: otherEmployeeId });

    const res = await request(app)
      .get('/api/appointments/overdue')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const empIds = (res.body as Array<{ employeeId: number }>).map((a) => a.employeeId);
    expect(empIds).toContain(employeeId);
    expect(empIds).toContain(otherEmployeeId);
  });

  it('ADMIN z filtrem ?employeeId zawęża listę', async () => {
    await createAppointment({ ageDays: 5, employeeUserId: employeeId });
    await createAppointment({ ageDays: 5, employeeUserId: otherEmployeeId });

    const res = await request(app)
      .get(`/api/appointments/overdue?employeeId=${otherEmployeeId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const items = res.body as Array<{ employeeId: number }>;
    expect(items.every((a) => a.employeeId === otherEmployeeId)).toBe(true);
  });

  it('lista NIE zawiera wizyt COMPLETED / CANCELLED / NO_SHOW', async () => {
    await createAppointment({ ageDays: 5, status: 'COMPLETED' });
    await createAppointment({ ageDays: 5, status: 'CANCELLED' });
    await createAppointment({ ageDays: 5, status: 'NO_SHOW' });
    const overdue = await createAppointment({ ageDays: 5, status: 'CONFIRMED' });

    const res = await request(app)
      .get('/api/appointments/overdue')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const ids = (res.body as Array<{ id: number }>).map((a) => a.id);
    expect(ids).toContain(overdue.id);
    expect(ids).toHaveLength(1);
  });

  it('lista NIE zawiera wizyt z przyszłości', async () => {
    await createAppointment({ ageDays: -1 }); // jutro
    const res = await request(app)
      .get('/api/appointments/overdue')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(0);
  });

  it('GET /overdue/count zwraca liczbę zaległych', async () => {
    await createAppointment({ ageDays: 5, employeeUserId: employeeId });
    await createAppointment({ ageDays: 5, employeeUserId: employeeId });
    await createAppointment({ ageDays: 5, employeeUserId: otherEmployeeId });

    const resEmp = await request(app)
      .get('/api/appointments/overdue/count')
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(resEmp.status).toBe(200);
    expect(resEmp.body.count).toBe(2);

    const resAdmin = await request(app)
      .get('/api/appointments/overdue/count')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(resAdmin.status).toBe(200);
    expect(resAdmin.body.count).toBe(3);
  });

  it('anon → 401 na overdue endpointach', async () => {
    const r1 = await request(app).get('/api/appointments/overdue');
    expect(r1.status).toBe(401);
    const r2 = await request(app).get('/api/appointments/overdue/count');
    expect(r2.status).toBe(401);
  });
});
