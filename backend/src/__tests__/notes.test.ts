import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import { createApp } from '../app.js';
import { prisma } from '../infra/prisma.js';

const app = createApp();
const adminEmail = 'admin-test@tatanga.eu';
const receptionEmail = 'reception-test@tatanga.eu';
const employeeEmail = 'employee-test@tatanga.eu';
const otherEmployeeEmail = 'note-other@tatanga.eu';
const password = 'TestPass2026';

let adminToken = '';
let receptionToken = '';
let employeeToken = '';
let otherEmployeeToken = '';

let employeeId = 0;
let otherEmployeeId = 0;
let receptionId = 0;
let adminId = 0;

let clientId = 0;
let appointmentMineId = 0;
let appointmentOtherId = 0;

async function login(email: string): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return res.body.accessToken as string;
}

beforeAll(async () => {
  // Drugi pracownik (autor cudzych notatek) — utworzony bezpośrednio w bazie,
  // żeby nie kolidować z fixturem appointments.test.ts.
  const passwordHash = await bcrypt.hash(password, 12);
  await prisma.user.upsert({
    where: { email: otherEmployeeEmail },
    update: { active: true, bookable: true },
    create: {
      email: otherEmployeeEmail,
      passwordHash,
      firstName: 'Other',
      lastName: 'Note',
      role: 'EMPLOYEE',
      active: true,
      bookable: true,
    },
  });

  adminToken = await login(adminEmail);
  receptionToken = await login(receptionEmail);
  employeeToken = await login(employeeEmail);
  otherEmployeeToken = await login(otherEmployeeEmail);

  const meAdmin = await request(app)
    .get('/api/auth/me')
    .set('Authorization', `Bearer ${adminToken}`);
  adminId = meAdmin.body.user.id as number;

  const meReception = await request(app)
    .get('/api/auth/me')
    .set('Authorization', `Bearer ${receptionToken}`);
  receptionId = meReception.body.user.id as number;

  const meEmployee = await request(app)
    .get('/api/auth/me')
    .set('Authorization', `Bearer ${employeeToken}`);
  employeeId = meEmployee.body.user.id as number;

  const meOther = await request(app)
    .get('/api/auth/me')
    .set('Authorization', `Bearer ${otherEmployeeToken}`);
  otherEmployeeId = meOther.body.user.id as number;

  // Klient testowy — unikalny dla tego pliku (inny telefon niż w innych testach).
  const c = await prisma.client.upsert({
    where: { phone: '+48700700700' },
    update: {},
    create: {
      firstName: 'Notes',
      lastName: 'Klient',
      phone: '+48700700700',
      searchKey: 'notes klient',
    },
  });
  clientId = c.id;

  // Dwie wizyty w „terminalnym" statusie COMPLETED — żeby move/cancel
  // w innych testach ich nie ruszały. Statusy COMPLETED i tak są ważne dla
  // notatek (matryca: notatki dla każdego statusu).
  const now = new Date();
  const aMine = await prisma.appointment.create({
    data: {
      clientId,
      employeeId,
      startAt: new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000),
      endAt: new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000 + 30 * 60 * 1000),
      status: 'COMPLETED',
      source: 'STAFF',
      totalDuration: 30,
      totalPrice: '50.00',
    },
  });
  appointmentMineId = aMine.id;

  const aOther = await prisma.appointment.create({
    data: {
      clientId,
      employeeId: otherEmployeeId,
      startAt: new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000),
      endAt: new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000 + 60 * 60 * 1000),
      status: 'COMPLETED',
      source: 'STAFF',
      totalDuration: 60,
      totalPrice: '180.00',
    },
  });
  appointmentOtherId = aOther.id;
});

describe('notes — CRUD i widoczność (Faza 8)', () => {
  let receptionTeamNoteId = 0;
  let receptionPrivateNoteId = 0;
  let employeeMineNoteId = 0;
  let otherEmployeeNoteId = 0;

  it('POST /appointments/:id/notes bez tokenu → 401', async () => {
    const res = await request(app)
      .post(`/api/appointments/${appointmentMineId}/notes`)
      .send({ body: 'x' });
    expect(res.status).toBe(401);
  });

  it('recepcja tworzy notatkę TEAM na cudzej wizycie (201)', async () => {
    const res = await request(app)
      .post(`/api/appointments/${appointmentMineId}/notes`)
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({ body: 'Klient prosił o spokojniejszą muzykę.', visibility: 'TEAM' });
    expect(res.status).toBe(201);
    expect(res.body.visibility).toBe('TEAM');
    expect(res.body.author.id).toBe(receptionId);
    expect(res.body.appointmentId).toBe(appointmentMineId);
    receptionTeamNoteId = res.body.id as number;
  });

  it('recepcja tworzy notatkę EMPLOYEE — domyślna visibility (201)', async () => {
    const res = await request(app)
      .post(`/api/appointments/${appointmentMineId}/notes`)
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({ body: 'Notatka prywatna recepcji.' });
    expect(res.status).toBe(201);
    expect(res.body.visibility).toBe('EMPLOYEE');
    receptionPrivateNoteId = res.body.id as number;
  });

  it('EMPLOYEE tworzy notatkę EMPLOYEE na własnej wizycie (201)', async () => {
    const res = await request(app)
      .post(`/api/appointments/${appointmentMineId}/notes`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ body: 'Użyłem pasty matującej.', visibility: 'EMPLOYEE' });
    expect(res.status).toBe(201);
    expect(res.body.author.id).toBe(employeeId);
    employeeMineNoteId = res.body.id as number;
  });

  it('EMPLOYEE NIE może tworzyć notatki na cudzej wizycie (403)', async () => {
    const res = await request(app)
      .post(`/api/appointments/${appointmentOtherId}/notes`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ body: 'cokolwiek' });
    expect(res.status).toBe(403);
  });

  it('drugi pracownik tworzy własną notatkę EMPLOYEE na swojej wizycie', async () => {
    const res = await request(app)
      .post(`/api/appointments/${appointmentOtherId}/notes`)
      .set('Authorization', `Bearer ${otherEmployeeToken}`)
      .send({ body: 'Sekret innego pracownika.', visibility: 'EMPLOYEE' });
    expect(res.status).toBe(201);
    otherEmployeeNoteId = res.body.id as number;
  });

  it('GET listy notatek wizyty: EMPLOYEE widzi swoją + cudzą TEAM, ale NIE cudzą EMPLOYEE', async () => {
    const res = await request(app)
      .get(`/api/appointments/${appointmentMineId}/notes`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    const ids = (res.body as Array<{ id: number }>).map((n) => n.id);
    expect(ids).toContain(receptionTeamNoteId); // cudza TEAM widoczna
    expect(ids).toContain(employeeMineNoteId); // własna
    expect(ids).not.toContain(receptionPrivateNoteId); // cudza EMPLOYEE niewidoczna
  });

  it('RECEPTION widzi własne (TEAM + EMPLOYEE) i cudzą EMPLOYEE pracownika? — NIE', async () => {
    const res = await request(app)
      .get(`/api/appointments/${appointmentMineId}/notes`)
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(200);
    const ids = (res.body as Array<{ id: number }>).map((n) => n.id);
    expect(ids).toContain(receptionTeamNoteId);
    expect(ids).toContain(receptionPrivateNoteId);
    // cudza EMPLOYEE (od employee) niewidoczna nawet dla recepcji
    expect(ids).not.toContain(employeeMineNoteId);
  });

  it('ADMIN widzi WSZYSTKIE notatki (również cudze EMPLOYEE)', async () => {
    const res = await request(app)
      .get(`/api/appointments/${appointmentMineId}/notes`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const ids = (res.body as Array<{ id: number }>).map((n) => n.id);
    expect(ids).toContain(receptionTeamNoteId);
    expect(ids).toContain(receptionPrivateNoteId);
    expect(ids).toContain(employeeMineNoteId);
  });

  it('EMPLOYEE NIE może czytać notatek cudzej wizyty (403)', async () => {
    const res = await request(app)
      .get(`/api/appointments/${appointmentOtherId}/notes`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(403);
  });

  it('PATCH /notes/:id — autor edytuje swoją notatkę (200)', async () => {
    const res = await request(app)
      .patch(`/api/notes/${employeeMineNoteId}`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ body: 'Użyłem pasty matującej + odżywki.' });
    expect(res.status).toBe(200);
    expect(res.body.body).toContain('odżywki');
  });

  it('PATCH /notes/:id — drugi pracownik NIE może edytować cudzej (403)', async () => {
    const res = await request(app)
      .patch(`/api/notes/${employeeMineNoteId}`)
      .set('Authorization', `Bearer ${otherEmployeeToken}`)
      .send({ body: 'sabotaż' });
    expect(res.status).toBe(403);
  });

  it('PATCH /notes/:id — recepcja NIE może edytować cudzej (403)', async () => {
    const res = await request(app)
      .patch(`/api/notes/${employeeMineNoteId}`)
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({ body: 'admin nie zauważy' });
    expect(res.status).toBe(403);
  });

  it('PATCH /notes/:id — ADMIN edytuje dowolną (200)', async () => {
    const res = await request(app)
      .patch(`/api/notes/${otherEmployeeNoteId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ visibility: 'TEAM' });
    expect(res.status).toBe(200);
    expect(res.body.visibility).toBe('TEAM');
  });

  it('PATCH /notes/:id z pustym body (zod) → 400', async () => {
    const res = await request(app)
      .patch(`/api/notes/${employeeMineNoteId}`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({});
    expect(res.status).toBe(400);
  });

  it('POST z body=" " (po trimie pusto) → 400', async () => {
    const res = await request(app)
      .post(`/api/appointments/${appointmentMineId}/notes`)
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({ body: '   ' });
    expect(res.status).toBe(400);
  });

  it('POST do nieistniejącej wizyty → 404', async () => {
    const res = await request(app)
      .post(`/api/appointments/9999999/notes`)
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({ body: 'x' });
    expect(res.status).toBe(404);
  });

  it('POST do wizyty CANCELLED jest dozwolone (decyzja Fazy 8)', async () => {
    const cancelled = await prisma.appointment.create({
      data: {
        clientId,
        employeeId,
        startAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
        endAt: new Date(Date.now() - 24 * 60 * 60 * 1000 + 30 * 60 * 1000),
        status: 'CANCELLED',
        source: 'STAFF',
        cancelledAt: new Date(),
        totalDuration: 30,
        totalPrice: '50.00',
      },
    });
    const res = await request(app)
      .post(`/api/appointments/${cancelled.id}/notes`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ body: 'Klientka zadzwoniła rano, nie dotrze.', visibility: 'TEAM' });
    expect(res.status).toBe(201);
  });

  it('DELETE /notes/:id — drugi pracownik NIE może usunąć cudzej (403)', async () => {
    const res = await request(app)
      .delete(`/api/notes/${receptionTeamNoteId}`)
      .set('Authorization', `Bearer ${otherEmployeeToken}`);
    expect(res.status).toBe(403);
  });

  it('DELETE /notes/:id — autor usuwa swoją (204)', async () => {
    const res = await request(app)
      .delete(`/api/notes/${receptionPrivateNoteId}`)
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(204);
  });

  it('DELETE /notes/:id — ADMIN usuwa cudzą (204)', async () => {
    const res = await request(app)
      .delete(`/api/notes/${employeeMineNoteId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(204);
  });

  it('audit log: zapisał wpisy dla create/update/delete', async () => {
    const logs = await prisma.auditLog.findMany({
      where: { entity: 'Note' },
      orderBy: { id: 'desc' },
      take: 50,
    });
    const actions = new Set(logs.map((l) => l.action));
    expect(actions.has('note.create')).toBe(true);
    expect(actions.has('note.update')).toBe(true);
    expect(actions.has('note.delete')).toBe(true);
  });
});

describe('clients history (Faza 8)', () => {
  it('GET /clients/:id/history zwraca wizyty z widocznymi notatkami (admin)', async () => {
    const res = await request(app)
      .get(`/api/clients/${clientId}/history`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBeGreaterThanOrEqual(2);
    expect(Array.isArray(res.body.items)).toBe(true);
    expect(res.body.items.length).toBeGreaterThan(0);

    // sortowanie DESC po startAt — najnowsza pierwsza.
    const dates = (res.body.items as Array<{ startAt: string }>).map((i) =>
      new Date(i.startAt).getTime(),
    );
    for (let i = 1; i < dates.length; i++) {
      expect(dates[i - 1]).toBeGreaterThanOrEqual(dates[i]);
    }
  });

  it('history search po treści notatki zwraca tylko wizyty z pasującą notatką', async () => {
    // Dorzucamy notatkę TEAM z unikalną frazą, żeby search ją znalazł.
    const r = await request(app)
      .post(`/api/appointments/${appointmentOtherId}/notes`)
      .set('Authorization', `Bearer ${otherEmployeeToken}`)
      .send({ body: 'Phrase-XYZ-history-search', visibility: 'TEAM' });
    expect(r.status).toBe(201);

    const res = await request(app)
      .get(`/api/clients/${clientId}/history`)
      .query({ search: 'XYZ-history-search' })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBe(1);
    expect(res.body.items[0].id).toBe(appointmentOtherId);
  });

  it('history: EMPLOYEE nie widzi cudzych EMPLOYEE-notatek w wynikach', async () => {
    // Dodajemy cudzą EMPLOYEE-notatkę z frazą.
    const r = await request(app)
      .post(`/api/appointments/${appointmentOtherId}/notes`)
      .set('Authorization', `Bearer ${otherEmployeeToken}`)
      .send({ body: 'Sekret-niewidoczny-dla-employee', visibility: 'EMPLOYEE' });
    expect(r.status).toBe(201);

    const adminRes = await request(app)
      .get(`/api/clients/${clientId}/history`)
      .query({ search: 'Sekret-niewidoczny' })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminRes.body.total).toBeGreaterThanOrEqual(1); // admin widzi

    const empRes = await request(app)
      .get(`/api/clients/${clientId}/history`)
      .query({ search: 'Sekret-niewidoczny' })
      .set('Authorization', `Bearer ${employeeToken}`);
    // Pracownik nie widzi cudzej EMPLOYEE-notatki, więc search nie znajduje
    // pasującej wizyty.
    expect(empRes.body.total).toBe(0);
  });

  it('GET /clients/:id/history dla nieistniejącego klienta → 404', async () => {
    const res = await request(app)
      .get('/api/clients/9999999/history')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
  });

  it('pracownik B widzi w historii klienta cudzą notatkę TEAM pracownika A', async () => {
    // Scenariusz: pracownik A (employee) na swojej wizycie tworzy notatkę
    // oznaczoną „udostępnij zespołowi" (visibility=TEAM). Pracownik B
    // (otherEmployee) ma własną wizytę z tym samym klientem i otwiera
    // historię klienta — powinien zobaczyć notatkę kolegi.
    const phrase = `Team-share-${Date.now()}`;
    const created = await request(app)
      .post(`/api/appointments/${appointmentMineId}/notes`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ body: phrase, visibility: 'TEAM' });
    expect(created.status).toBe(201);
    expect(created.body.visibility).toBe('TEAM');
    expect(created.body.author.id).toBe(employeeId);

    // Pracownik B czyta historię klienta — notatka kolegi powinna być widoczna.
    const res = await request(app)
      .get(`/api/clients/${clientId}/history`)
      .query({ search: phrase })
      .set('Authorization', `Bearer ${otherEmployeeToken}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.items[0].id).toBe(appointmentMineId);
    const noteBodies = (res.body.items[0].notes as Array<{ body: string }>).map(
      (n) => n.body,
    );
    expect(noteBodies).toContain(phrase);

    // Kontrola negatywna: gdyby ta sama notatka była EMPLOYEE-only,
    // pracownik B by jej NIE zobaczył.
    const privatePhrase = `Private-${Date.now()}`;
    await request(app)
      .post(`/api/appointments/${appointmentMineId}/notes`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ body: privatePhrase, visibility: 'EMPLOYEE' });
    const resPrivate = await request(app)
      .get(`/api/clients/${clientId}/history`)
      .query({ search: privatePhrase })
      .set('Authorization', `Bearer ${otherEmployeeToken}`);
    expect(resPrivate.body.total).toBe(0);
  });

  // Tłumimy ostrzeżenie ESLinta — zmienne fixturowe (adminId, employeeId,
  // receptionId, otherEmployeeId) wykorzystywane są w asercjach wyżej.
  it('fixtures sanity', () => {
    expect(adminId).toBeGreaterThan(0);
    expect(employeeId).toBeGreaterThan(0);
    expect(receptionId).toBeGreaterThan(0);
    expect(otherEmployeeId).toBeGreaterThan(0);
  });
});
