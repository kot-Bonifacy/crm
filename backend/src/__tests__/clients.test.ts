import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';

const app = createApp();
const adminEmail = 'admin-test@tatanga.eu';
const receptionEmail = 'reception-test@tatanga.eu';
const employeeEmail = 'employee-test@tatanga.eu';
const password = 'TestPass2026';

let adminToken = '';
let receptionToken = '';
let employeeToken = '';

async function login(email: string): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return res.body.accessToken as string;
}

beforeAll(async () => {
  adminToken = await login(adminEmail);
  receptionToken = await login(receptionEmail);
  employeeToken = await login(employeeEmail);
});

describe('clients CRUD', () => {
  let clientId = 0;

  it('GET /clients bez tokenu → 401', async () => {
    const res = await request(app).get('/api/clients');
    expect(res.status).toBe(401);
  });

  it('recepcja tworzy klienta z numerem PL bez prefiksu (201, normalizacja → +48...)', async () => {
    const res = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        firstName: 'Anna',
        lastName: 'Kowalska',
        phone: '512 345 678',
        email: 'anna@example.com',
        marketingConsent: true,
        rodoConsent: true,
      });
    expect(res.status).toBe(201);
    expect(res.body.phone).toBe('+48512345678');
    expect(res.body.email).toBe('anna@example.com');
    expect(res.body.rodoConsent).toBe(true);
    expect(res.body.rodoConsentAt).toBeTruthy();
    clientId = res.body.id as number;
  });

  it('konflikt na duplikacie telefonu (różny zapis tego samego numeru) → 409', async () => {
    const res = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({ firstName: 'Inna', phone: '+48 512 345 678', rodoConsent: true });
    expect(res.status).toBe(409);
  });

  it('odrzuca nieprawidłowy numer (400)', async () => {
    const res = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({ firstName: 'X', phone: 'abc-123', rodoConsent: true });
    expect(res.status).toBe(400);
  });

  it('employee nie może tworzyć klienta (403)', async () => {
    const res = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ firstName: 'Y', phone: '+48600111222' });
    expect(res.status).toBe(403);
  });

  it('employee może czytać listę (200)', async () => {
    const res = await request(app)
      .get('/api/clients')
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.items)).toBe(true);
    expect(typeof res.body.total).toBe('number');
  });

  it('wyszukiwanie po fragmencie telefonu znajduje klienta', async () => {
    const res = await request(app)
      .get('/api/clients')
      .query({ search: '345 678' })
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(200);
    expect(res.body.items.some((c: { id: number }) => c.id === clientId)).toBe(true);
  });

  it('wyszukiwanie po imieniu jest częściowe', async () => {
    const res = await request(app)
      .get('/api/clients')
      .query({ search: 'Ann' })
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(200);
    expect(res.body.items.some((c: { id: number }) => c.id === clientId)).toBe(true);
  });

  it('wyszukiwanie po imieniu małymi literami (case-insensitive)', async () => {
    const res = await request(app)
      .get('/api/clients')
      .query({ search: 'anna' })
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(200);
    expect(res.body.items.some((c: { id: number }) => c.id === clientId)).toBe(true);
  });

  it('wyszukiwanie po nazwisku znajduje klienta', async () => {
    const res = await request(app)
      .get('/api/clients')
      .query({ search: 'kowalska' })
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(200);
    expect(res.body.items.some((c: { id: number }) => c.id === clientId)).toBe(true);
  });

  it('wyszukiwanie ignoruje polskie diakrytyki (Wójcik ↔ wojcik, Łukasz ↔ lukasz)', async () => {
    // Tworzymy klientów z polskimi znakami w nazwiskach.
    const wojcik = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        firstName: 'Maria',
        lastName: 'Wójcik',
        phone: '+48600200300',
        rodoConsent: true,
      });
    expect(wojcik.status).toBe(201);

    const lukasz = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        firstName: 'Łukasz',
        lastName: 'Żak',
        phone: '+48600200400',
        rodoConsent: true,
      });
    expect(lukasz.status).toBe(201);

    // "wojcik" (bez diakrytyku, małymi) musi znaleźć "Wójcik".
    const r1 = await request(app)
      .get('/api/clients')
      .query({ search: 'wojcik' })
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(r1.status).toBe(200);
    expect(r1.body.items.some((c: { id: number }) => c.id === wojcik.body.id)).toBe(true);

    // "luk" (bez Ł, małymi) musi znaleźć "Łukasz".
    const r2 = await request(app)
      .get('/api/clients')
      .query({ search: 'luk' })
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(r2.status).toBe(200);
    expect(r2.body.items.some((c: { id: number }) => c.id === lukasz.body.id)).toBe(true);

    // Dla pewności — działa też z oryginalną pisownią.
    const r3 = await request(app)
      .get('/api/clients')
      .query({ search: 'Żak' })
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(r3.status).toBe(200);
    expect(r3.body.items.some((c: { id: number }) => c.id === lukasz.body.id)).toBe(true);
  });

  it('paginacja respektuje pageSize i zwraca total', async () => {
    // Dodatkowi klienci dla paginacji (9-cyfrowe numery PL).
    for (let i = 0; i < 3; i++) {
      const r = await request(app)
        .post('/api/clients')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          firstName: `Pag${i}`,
          phone: `+4860010010${i}`,
          rodoConsent: true,
        });
      expect(r.status).toBe(201);
    }
    const res = await request(app)
      .get('/api/clients')
      .query({ page: '1', pageSize: '2' })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBe(2);
    expect(res.body.pageSize).toBe(2);
    expect(res.body.total).toBeGreaterThanOrEqual(4);
  });

  it('PATCH zmienia dane (recepcja, 200)', async () => {
    const res = await request(app)
      .patch(`/api/clients/${clientId}`)
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({ firstName: 'Anna Maria', notes: 'Preferuje rano.' });
    expect(res.status).toBe(200);
    expect(res.body.firstName).toBe('Anna Maria');
    expect(res.body.notes).toBe('Preferuje rano.');
  });

  it('zdjęcie zgody RODO czyści rodoConsentAt', async () => {
    const res = await request(app)
      .patch(`/api/clients/${clientId}`)
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({ rodoConsent: false });
    expect(res.status).toBe(200);
    expect(res.body.rodoConsent).toBe(false);
    expect(res.body.rodoConsentAt).toBeNull();
  });

  it('employee nie może edytować (403)', async () => {
    const res = await request(app)
      .patch(`/api/clients/${clientId}`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ firstName: 'X' });
    expect(res.status).toBe(403);
  });

  it('recepcja NIE może anonimizować (403)', async () => {
    const res = await request(app)
      .post(`/api/clients/${clientId}/anonymize`)
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(403);
  });

  it('recepcja NIE może eksportować (403)', async () => {
    const res = await request(app)
      .get(`/api/clients/${clientId}/export`)
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(403);
  });

  it('admin eksportuje dane klienta (200)', async () => {
    const res = await request(app)
      .get(`/api/clients/${clientId}/export`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.client.id).toBe(clientId);
    expect(Array.isArray(res.body.appointments)).toBe(true);
    expect(res.body.exportedAt).toBeTruthy();
  });

  it('admin anonimizuje (firstName=ANONIM, anonymizedAt set)', async () => {
    const res = await request(app)
      .post(`/api/clients/${clientId}/anonymize`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.firstName).toBe('ANONIM');
    expect(res.body.lastName).toBeNull();
    expect(res.body.email).toBeNull();
    expect(res.body.phone.startsWith('ANON_')).toBe(true);
    expect(res.body.anonymizedAt).toBeTruthy();
  });

  it('po anonimizacji edycja zwraca 409', async () => {
    const res = await request(app)
      .patch(`/api/clients/${clientId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ firstName: 'X' });
    expect(res.status).toBe(409);
  });

  it('domyślnie zanonimizowani są ukryci w liście, includeAnonymized=true ich pokazuje', async () => {
    const hidden = await request(app)
      .get('/api/clients')
      .query({ search: 'ANONIM' })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(hidden.body.items.some((c: { id: number }) => c.id === clientId)).toBe(false);

    const shown = await request(app)
      .get('/api/clients')
      .query({ includeAnonymized: 'true', search: 'ANONIM' })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(shown.body.items.some((c: { id: number }) => c.id === clientId)).toBe(true);
  });
});

describe('Faza 12 — locale klienta (staff może oznaczyć anglojęzycznego)', () => {
  it('domyślnie nowy klient ma locale=PL', async () => {
    const res = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        firstName: 'DefaultLocale',
        phone: '+48700300100',
        rodoConsent: true,
      });
    expect(res.status).toBe(201);
    expect(res.body.locale).toBe('PL');
  });

  it('można utworzyć klienta z locale=EN', async () => {
    const res = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        firstName: 'Mary',
        lastName: 'Smith',
        phone: '+48700300101',
        locale: 'EN',
        rodoConsent: true,
      });
    expect(res.status).toBe(201);
    expect(res.body.locale).toBe('EN');
  });

  it('PATCH zmienia locale PL → EN i odwrotnie', async () => {
    const created = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        firstName: 'Switch',
        phone: '+48700300102',
        rodoConsent: true,
      });
    expect(created.status).toBe(201);
    expect(created.body.locale).toBe('PL');

    const toEn = await request(app)
      .patch(`/api/clients/${created.body.id}`)
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({ locale: 'EN' });
    expect(toEn.status).toBe(200);
    expect(toEn.body.locale).toBe('EN');

    const toPl = await request(app)
      .patch(`/api/clients/${created.body.id}`)
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({ locale: 'PL' });
    expect(toPl.status).toBe(200);
    expect(toPl.body.locale).toBe('PL');
  });

  it('odrzuca nieprawidłową wartość locale (400)', async () => {
    const res = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        firstName: 'Bad',
        phone: '+48700300103',
        locale: 'DE',
        rodoConsent: true,
      });
    expect(res.status).toBe(400);
  });

  it('lista klientów zawiera pole locale', async () => {
    const res = await request(app)
      .get('/api/clients')
      .query({ search: 'Mary' })
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(200);
    const found = (res.body.items as Array<{ firstName: string; locale: string }>).find(
      (c) => c.firstName === 'Mary',
    );
    expect(found).toBeDefined();
    expect(found?.locale).toBe('EN');
  });
});
