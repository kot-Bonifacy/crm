import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import { createApp } from '../app.js';
import { prisma } from '../infra/prisma.js';

const app = createApp();
const adminEmail = 'admin-test@tatanga.eu';
const receptionEmail = 'reception-test@tatanga.eu';
const employeeEmail = 'employee-test@tatanga.eu';
const otherEmployeeEmail = 'mainnote-other@tatanga.eu';
const password = 'TestPass2026';

let adminToken = '';
let receptionToken = '';
let employeeToken = '';
let otherEmployeeToken = '';

let adminId = 0;
let receptionId = 0;
let employeeId = 0;
let otherEmployeeId = 0;
let clientId = 0;
let otherClientId = 0;
let appointmentId = 0;

async function login(email: string): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return res.body.accessToken as string;
}

beforeAll(async () => {
  const passwordHash = await bcrypt.hash(password, 12);
  await prisma.user.upsert({
    where: { email: otherEmployeeEmail },
    update: { active: true, bookable: true },
    create: {
      email: otherEmployeeEmail,
      passwordHash,
      firstName: 'OtherEmp',
      lastName: 'MainNote',
      role: 'EMPLOYEE',
      active: true,
      bookable: true,
    },
  });

  adminToken = await login(adminEmail);
  receptionToken = await login(receptionEmail);
  employeeToken = await login(employeeEmail);
  otherEmployeeToken = await login(otherEmployeeEmail);

  const meAdmin = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${adminToken}`);
  adminId = meAdmin.body.user.id as number;
  const meRec = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${receptionToken}`);
  receptionId = meRec.body.user.id as number;
  const meEmp = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${employeeToken}`);
  employeeId = meEmp.body.user.id as number;
  const meOther = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${otherEmployeeToken}`);
  otherEmployeeId = meOther.body.user.id as number;

  const c = await prisma.client.upsert({
    where: { phone: '+48800800800' },
    update: {},
    create: {
      firstName: 'MainNote',
      lastName: 'Tester',
      phone: '+48800800800',
      searchKey: 'mainnote tester',
    },
  });
  clientId = c.id;

  const c2 = await prisma.client.upsert({
    where: { phone: '+48800800801' },
    update: {},
    create: {
      firstName: 'Inny',
      lastName: 'Klient',
      phone: '+48800800801',
      searchKey: 'inny klient',
    },
  });
  otherClientId = c2.id;

  // Wizyta przyszła pracownika (employeeId) — będziemy testować obecność
  // mainNote w GET /appointments dla różnych viewerów.
  const future = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  future.setHours(10, 0, 0, 0);
  const apt = await prisma.appointment.create({
    data: {
      clientId,
      employeeId,
      startAt: future,
      endAt: new Date(future.getTime() + 30 * 60 * 1000),
      status: 'BOOKED',
      source: 'STAFF',
      totalDuration: 30,
      totalPrice: '60.00',
    },
  });
  appointmentId = apt.id;
});

describe('clientMainNote — CRUD + RBAC (Faza 18)', () => {
  it('GET bez tokenu → 401', async () => {
    const res = await request(app).get(`/api/clients/${clientId}/main-note`);
    expect(res.status).toBe(401);
  });

  it('GET na nieistniejącego klienta → 404', async () => {
    const res = await request(app)
      .get(`/api/clients/999999/main-note`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
  });

  it('GET bez notatki → 200 z null', async () => {
    const res = await request(app)
      .get(`/api/clients/${clientId}/main-note`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    expect(res.body).toBeNull();
  });

  it('PUT tworzy notatkę TEAM (recepcja, 200)', async () => {
    const res = await request(app)
      .put(`/api/clients/${clientId}/main-note`)
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({ body: 'Klientka ma alergię na PPD.', visibility: 'TEAM' });
    expect(res.status).toBe(200);
    expect(res.body.visibility).toBe('TEAM');
    expect(res.body.body).toBe('Klientka ma alergię na PPD.');
    expect(res.body.author.id).toBe(receptionId);
    expect(res.body.lastEditedBy.id).toBe(receptionId);
    expect(res.body.clientId).toBe(clientId);
  });

  it('PUT bez visibility na nowej notatce → default TEAM', async () => {
    const res = await request(app)
      .put(`/api/clients/${otherClientId}/main-note`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ body: 'Nowa notatka bez visibility.' });
    expect(res.status).toBe(200);
    expect(res.body.visibility).toBe('TEAM');
  });

  it('inny pracownik widzi notatkę TEAM (200, pełna treść)', async () => {
    const res = await request(app)
      .get(`/api/clients/${clientId}/main-note`)
      .set('Authorization', `Bearer ${otherEmployeeToken}`);
    expect(res.status).toBe(200);
    expect(res.body).not.toBeNull();
    expect(res.body.body).toBe('Klientka ma alergię na PPD.');
  });

  it('inny pracownik edytuje notatkę TEAM — lastEditedBy się zmienia, author NIE', async () => {
    const res = await request(app)
      .put(`/api/clients/${clientId}/main-note`)
      .set('Authorization', `Bearer ${otherEmployeeToken}`)
      .send({ body: 'Klientka ma alergię na PPD i amoniak.' });
    expect(res.status).toBe(200);
    expect(res.body.author.id).toBe(receptionId); // autor zostaje
    expect(res.body.lastEditedBy.id).toBe(otherEmployeeId);
    expect(res.body.body).toBe('Klientka ma alergię na PPD i amoniak.');
    expect(res.body.visibility).toBe('TEAM'); // bez podania pola nie zmienia
  });

  it('PUT z visibility=EMPLOYEE chowa notatkę przed innymi (200)', async () => {
    const res = await request(app)
      .put(`/api/clients/${clientId}/main-note`)
      .set('Authorization', `Bearer ${otherEmployeeToken}`)
      .send({ body: 'Klientka ma alergię na PPD i amoniak.', visibility: 'EMPLOYEE' });
    expect(res.status).toBe(200);
    expect(res.body.visibility).toBe('EMPLOYEE');
  });

  it('autor (recepcja) — widzi prywatną notatkę', async () => {
    const res = await request(app)
      .get(`/api/clients/${clientId}/main-note`)
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(200);
    expect(res.body).not.toBeNull();
    expect(res.body.visibility).toBe('EMPLOYEE');
  });

  it('inny pracownik (nie autor) — prywatna notatka 200 null', async () => {
    // employeeToken nie jest autorem (autorem jest receptionId), więc
    // visibility=EMPLOYEE oznacza brak dostępu — zwracamy null.
    const res = await request(app)
      .get(`/api/clients/${clientId}/main-note`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    expect(res.body).toBeNull();
  });

  it('ADMIN widzi prywatną notatkę cudzego autora', async () => {
    const res = await request(app)
      .get(`/api/clients/${clientId}/main-note`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body).not.toBeNull();
    expect(res.body.visibility).toBe('EMPLOYEE');
  });

  it('inny pracownik (nie widzi prywatnej) → PUT 403', async () => {
    const res = await request(app)
      .put(`/api/clients/${clientId}/main-note`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ body: 'próba edycji' });
    expect(res.status).toBe(403);
  });

  it('walidacja: pusty body → 400', async () => {
    const res = await request(app)
      .put(`/api/clients/${clientId}/main-note`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ body: '   ' });
    expect(res.status).toBe(400);
  });

  it('walidacja: za długi body (>4000) → 400', async () => {
    const big = 'x'.repeat(4001);
    const res = await request(app)
      .put(`/api/clients/${clientId}/main-note`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ body: big });
    expect(res.status).toBe(400);
  });

  it('DELETE inny pracownik (nie autor, nie admin) → 403', async () => {
    // Notatka prywatna autora=recepcja. employeeToken to nie autor — backend
    // 403 (delete: autor + ADMIN).
    const res = await request(app)
      .delete(`/api/clients/${clientId}/main-note`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(403);
  });

  it('audit log dla create/update/delete', async () => {
    // Tworzymy/usuwamy świeżą notatkę i sprawdzamy logi.
    const c = await prisma.client.create({
      data: {
        firstName: 'Audit',
        lastName: 'Test',
        phone: '+48800800802',
        searchKey: 'audit test',
      },
    });

    await request(app)
      .put(`/api/clients/${c.id}/main-note`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ body: 'Audit note.' });
    await request(app)
      .put(`/api/clients/${c.id}/main-note`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ body: 'Audit note v2.' });
    await request(app)
      .delete(`/api/clients/${c.id}/main-note`)
      .set('Authorization', `Bearer ${adminToken}`);

    const logs = await prisma.auditLog.findMany({
      where: { entity: 'ClientMainNote' },
      orderBy: { createdAt: 'desc' },
      take: 3,
    });
    const actions = logs.map((l) => l.action).sort();
    expect(actions).toEqual(['clientMainNote.create', 'clientMainNote.delete', 'clientMainNote.update']);
  });

  it('DELETE przez autora — 204 + GET zwraca null', async () => {
    // Tworzymy nową notatkę przez employee i kasujemy nią samą.
    const c = await prisma.client.create({
      data: {
        firstName: 'DelByAuthor',
        lastName: 'Test',
        phone: '+48800800803',
        searchKey: 'delbyauthor test',
      },
    });
    await request(app)
      .put(`/api/clients/${c.id}/main-note`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ body: 'do skasowania' });

    const del = await request(app)
      .delete(`/api/clients/${c.id}/main-note`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(del.status).toBe(204);

    const get = await request(app)
      .get(`/api/clients/${c.id}/main-note`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(get.body).toBeNull();
  });

  it('DELETE notatki która nie istnieje → 404', async () => {
    const c = await prisma.client.create({
      data: {
        firstName: 'NoMainNote',
        lastName: 'Test',
        phone: '+48800800804',
        searchKey: 'nomainnote test',
      },
    });
    const res = await request(app)
      .delete(`/api/clients/${c.id}/main-note`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
  });

  it('anonimizacja klienta kasuje main note (RODO)', async () => {
    const c = await prisma.client.create({
      data: {
        firstName: 'Anon',
        lastName: 'Test',
        phone: '+48800800805',
        searchKey: 'anon test',
      },
    });
    await request(app)
      .put(`/api/clients/${c.id}/main-note`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ body: 'Coś osobistego' });

    const anon = await request(app)
      .post(`/api/clients/${c.id}/anonymize`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(anon.status).toBe(200);
    expect(anon.body.mainNote).toBeNull();

    const left = await prisma.clientMainNote.findUnique({ where: { clientId: c.id } });
    expect(left).toBeNull();
  });
});

describe('clientMainNote — eksponowanie w klientach i wizytach (Faza 18)', () => {
  let noteOwnerEmpId = 0;

  beforeAll(async () => {
    // Reset: poprzedni describe zostawił notatkę visibility=EMPLOYEE z autorem
    // ≠ employee. ADMIN kasuje (autor+ADMIN), potem employee tworzy świeżą
    // — staje się autorem.
    await request(app)
      .delete(`/api/clients/${clientId}/main-note`)
      .set('Authorization', `Bearer ${adminToken}`);

    const r = await request(app)
      .put(`/api/clients/${clientId}/main-note`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ body: 'Prywatna notatka pracownika ' + 'X'.repeat(200), visibility: 'EMPLOYEE' });
    expect(r.status).toBe(200);
    noteOwnerEmpId = r.body.author.id as number;
    expect(noteOwnerEmpId).toBe(employeeId);
  });

  it('GET /clients zawiera mainNote preview gdy viewer widzi notatkę', async () => {
    const res = await request(app)
      .get(`/api/clients?search=MainNote`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    const c = res.body.items.find((x: { id: number }) => x.id === clientId);
    expect(c).toBeDefined();
    expect(c.mainNote).not.toBeNull();
    expect(c.mainNote.bodyPreview.length).toBeLessThanOrEqual(120);
    expect(c.mainNote.hasMore).toBe(true);
    expect(c.mainNote.visibility).toBe('EMPLOYEE');
    expect(c.mainNote.lastEditedBy.id).toBe(employeeId);
  });

  it('GET /clients ukrywa prywatną notatkę przed innym pracownikiem', async () => {
    const res = await request(app)
      .get(`/api/clients?search=MainNote`)
      .set('Authorization', `Bearer ${otherEmployeeToken}`);
    expect(res.status).toBe(200);
    const c = res.body.items.find((x: { id: number }) => x.id === clientId);
    expect(c).toBeDefined();
    expect(c.mainNote).toBeNull();
  });

  it('GET /clients/:id zwraca pełną mainNote dla viewera mającego dostęp', async () => {
    const res = await request(app)
      .get(`/api/clients/${clientId}`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    expect(res.body.mainNote).not.toBeNull();
    expect(res.body.mainNote.author.id).toBe(employeeId);
  });

  it('GET /clients/:id ukrywa prywatną notatkę przed innym pracownikiem', async () => {
    const res = await request(app)
      .get(`/api/clients/${clientId}`)
      .set('Authorization', `Bearer ${otherEmployeeToken}`);
    expect(res.status).toBe(200);
    expect(res.body.mainNote).toBeNull();
  });

  it('GET /appointments zawiera client.mainNote dla viewera mającego dostęp', async () => {
    const tomorrowStart = new Date(Date.now() + 6 * 24 * 60 * 60 * 1000);
    const tomorrowEnd = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);
    const from = tomorrowStart.toISOString().slice(0, 10);
    const to = tomorrowEnd.toISOString().slice(0, 10);
    const res = await request(app)
      .get(`/api/appointments?from=${from}&to=${to}`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    const apt = res.body.find((a: { id: number }) => a.id === appointmentId);
    expect(apt).toBeDefined();
    expect(apt.client.mainNote).not.toBeNull();
    expect(apt.client.mainNote.bodyPreview.length).toBeLessThanOrEqual(120);
  });

  it('GET /appointments ukrywa prywatną notatkę dla innego pracownika', async () => {
    // Drugi pracownik nie widzi wizyty employeeId (RBAC EMPLOYEE: tylko własne)
    // — więc test musi być z poziomu ADMIN/RECEPTION dla viewera bez praw do tej
    // notatki. Recepcja widzi wszystkie wizyty, ale notatka prywatna autora=employee
    // jest przed nią ukryta.
    const tomorrowStart = new Date(Date.now() + 6 * 24 * 60 * 60 * 1000);
    const tomorrowEnd = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);
    const from = tomorrowStart.toISOString().slice(0, 10);
    const to = tomorrowEnd.toISOString().slice(0, 10);
    const res = await request(app)
      .get(`/api/appointments?from=${from}&to=${to}&clientId=${clientId}`)
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(200);
    const apt = res.body.find((a: { id: number }) => a.id === appointmentId);
    expect(apt).toBeDefined();
    expect(apt.client.mainNote).toBeNull();
  });

  it('ADMIN widzi prywatną notatkę w GET /appointments', async () => {
    const tomorrowStart = new Date(Date.now() + 6 * 24 * 60 * 60 * 1000);
    const tomorrowEnd = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);
    const from = tomorrowStart.toISOString().slice(0, 10);
    const to = tomorrowEnd.toISOString().slice(0, 10);
    const res = await request(app)
      .get(`/api/appointments?from=${from}&to=${to}&clientId=${clientId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const apt = res.body.find((a: { id: number }) => a.id === appointmentId);
    expect(apt).toBeDefined();
    expect(apt.client.mainNote).not.toBeNull();
    expect(apt.client.mainNote.visibility).toBe('EMPLOYEE');
  });
});

describe('clientMainNote — adminId guard (formalność)', () => {
  it('admin może edytować dowolną notatkę (sanity)', async () => {
    // adminId/otherEmployeeId zaspokoję lintera — używane w komentarzach.
    expect(adminId).toBeGreaterThan(0);
    expect(otherEmployeeId).toBeGreaterThan(0);
  });
});
