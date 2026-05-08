import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';

const app = createApp();
const adminEmail = 'admin-test@tatanga.eu';
const employeeEmail = 'employee-test@tatanga.eu';
const password = 'TestPass2026';

let adminToken = '';
let employeeToken = '';
let adminId = 0;
let serviceA = 0;
let serviceB = 0;

async function login(email: string, pass = password): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ email, password: pass });
  expect(res.status).toBe(200);
  return res.body.accessToken as string;
}

beforeAll(async () => {
  adminToken = await login(adminEmail);
  employeeToken = await login(employeeEmail);

  const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${adminToken}`);
  adminId = me.body.user.id as number;

  // Tworzymy 2 testowe usługi do przypisania.
  const a = await request(app)
    .post('/api/services')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'UsersTest A', durationMinutes: 30, price: '50' });
  serviceA = a.body.id as number;
  const b = await request(app)
    .post('/api/services')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'UsersTest B', durationMinutes: 60, price: '100' });
  serviceB = b.body.id as number;
});

describe('users CRUD (admin)', () => {
  let createdId = 0;

  it('GET /users bez tokenu → 401', async () => {
    const res = await request(app).get('/api/users');
    expect(res.status).toBe(401);
  });

  it('employee nie może odczytać listy (403)', async () => {
    const res = await request(app)
      .get('/api/users')
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(403);
  });

  it('GET /users/directory dostępny dla każdego zalogowanego (200)', async () => {
    const employeeRes = await request(app)
      .get('/api/users/directory')
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(employeeRes.status).toBe(200);
    expect(Array.isArray(employeeRes.body)).toBe(true);
    expect(employeeRes.body.every((u: { active: boolean }) => u.active)).toBe(true);
    // Skrócone DTO — nie ma pola `email`.
    expect(employeeRes.body[0].email).toBeUndefined();

    const anon = await request(app).get('/api/users/directory');
    expect(anon.status).toBe(401);
  });

  it('admin tworzy pracownika (201)', async () => {
    const res = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        email: 'newbie@tatanga.eu',
        password: 'NewbiePass1',
        firstName: 'Nowy',
        lastName: 'Pracownik',
        role: 'EMPLOYEE',
        bookable: true,
        color: '#abcdef',
      });
    expect(res.status).toBe(201);
    expect(res.body.email).toBe('newbie@tatanga.eu');
    expect(res.body.bookable).toBe(true);
    expect(res.body.serviceIds).toEqual([]);
    createdId = res.body.id as number;
  });

  it('walidacja: hasło za krótkie → 400', async () => {
    const res = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        email: 'short@tatanga.eu',
        password: 'abc',
        firstName: 'X',
        lastName: 'Y',
        role: 'EMPLOYEE',
      });
    expect(res.status).toBe(400);
  });

  it('konflikt e-maila → 409', async () => {
    const res = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        email: 'newbie@tatanga.eu',
        password: 'AnotherPass1',
        firstName: 'A',
        lastName: 'B',
        role: 'EMPLOYEE',
      });
    expect(res.status).toBe(409);
  });

  it('admin przypisuje usługi (PUT services)', async () => {
    const res = await request(app)
      .put(`/api/users/${createdId}/services`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ serviceIds: [serviceA, serviceB] });
    expect(res.status).toBe(200);
    expect(res.body.serviceIds.sort()).toEqual([serviceA, serviceB].sort());
  });

  it('reset hasła (204) i logowanie nowym hasłem działa', async () => {
    const res = await request(app)
      .post(`/api/users/${createdId}/password`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ password: 'BrandNewPass1' });
    expect(res.status).toBe(204);

    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'newbie@tatanga.eu', password: 'BrandNewPass1' });
    expect(login.status).toBe(200);
  });

  it('admin nie może odebrać sobie roli ADMIN (400)', async () => {
    const res = await request(app)
      .patch(`/api/users/${adminId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'EMPLOYEE' });
    expect(res.status).toBe(400);
  });

  it('admin nie może dezaktywować sam siebie (400)', async () => {
    const res = await request(app)
      .delete(`/api/users/${adminId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(400);
  });

  it('admin dezaktywuje pracownika i przywraca', async () => {
    const del = await request(app)
      .delete(`/api/users/${createdId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(del.status).toBe(200);
    expect(del.body.active).toBe(false);

    const act = await request(app)
      .post(`/api/users/${createdId}/activate`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(act.status).toBe(200);
    expect(act.body.active).toBe(true);
  });

  it('odrzuca przypisanie nieaktywnej usługi', async () => {
    const dis = await request(app)
      .delete(`/api/services/${serviceA}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(dis.status).toBe(200);

    const res = await request(app)
      .put(`/api/users/${createdId}/services`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ serviceIds: [serviceA] });
    expect(res.status).toBe(400);

    // przywróć dla kolejnych testów
    await request(app)
      .post(`/api/services/${serviceA}/activate`)
      .set('Authorization', `Bearer ${adminToken}`);
  });
});

describe('users bookable flag', () => {
  let bookableId = 0;
  let nonBookableId = 0;

  it('domyślnie bookable=false jeśli pominięte przy create', async () => {
    const res = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        email: 'no-bookable@tatanga.eu',
        password: 'TestPass2026',
        firstName: 'Brak',
        lastName: 'Flagi',
        role: 'EMPLOYEE',
      });
    expect(res.status).toBe(201);
    expect(res.body.bookable).toBe(false);
    nonBookableId = res.body.id as number;
  });

  it('odrzuca przypisanie usług do non-bookable (400)', async () => {
    const res = await request(app)
      .put(`/api/users/${nonBookableId}/services`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ serviceIds: [serviceB] });
    expect(res.status).toBe(400);
    expect(String(res.body.error.message)).toMatch(/Wykonuje usługi/);
  });

  it('PATCH bookable=true otwiera możliwość przypisania usług', async () => {
    const patch = await request(app)
      .patch(`/api/users/${nonBookableId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ bookable: true });
    expect(patch.status).toBe(200);
    expect(patch.body.bookable).toBe(true);

    const put = await request(app)
      .put(`/api/users/${nonBookableId}/services`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ serviceIds: [serviceB] });
    expect(put.status).toBe(200);
    expect(put.body.serviceIds).toEqual([serviceB]);
    bookableId = nonBookableId;
  });

  it('odrzuca PATCH bookable=false gdy pracownik ma usługi (400)', async () => {
    const res = await request(app)
      .patch(`/api/users/${bookableId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ bookable: false });
    expect(res.status).toBe(400);
    expect(String(res.body.error.message)).toMatch(/specjalizacje/);
  });

  it('PATCH bookable=false działa po wyczyszczeniu specjalizacji', async () => {
    await request(app)
      .put(`/api/users/${bookableId}/services`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ serviceIds: [] });
    const res = await request(app)
      .patch(`/api/users/${bookableId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ bookable: false });
    expect(res.status).toBe(200);
    expect(res.body.bookable).toBe(false);
  });

  it('zaufana RECEPTION + bookable=true może mieć specjalizacje', async () => {
    const create = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        email: 'trusted-reception@tatanga.eu',
        password: 'TestPass2026',
        firstName: 'Zaufana',
        lastName: 'Recepcja',
        role: 'RECEPTION',
        bookable: true,
      });
    expect(create.status).toBe(201);
    expect(create.body.role).toBe('RECEPTION');
    expect(create.body.bookable).toBe(true);

    const put = await request(app)
      .put(`/api/users/${create.body.id}/services`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ serviceIds: [serviceB] });
    expect(put.status).toBe(200);
    expect(put.body.serviceIds).toEqual([serviceB]);
  });

  it('GET /users/directory?bookable=true zwraca tylko bookable', async () => {
    const res = await request(app)
      .get('/api/users/directory')
      .query({ bookable: 'true' })
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body.every((u: { bookable: boolean }) => u.bookable === true)).toBe(true);
  });

  it('GET /users/directory bez filtra zwraca wszystkich aktywnych', async () => {
    const res = await request(app)
      .get('/api/users/directory')
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    const hasNonBookable = res.body.some((u: { bookable: boolean }) => u.bookable === false);
    expect(hasNonBookable).toBe(true); // admin-test fixture jest bookable=false
  });

  it('GET /auth/me zwraca pole bookable', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    expect(res.body.user.bookable).toBe(true); // employee-test ma bookable=true
  });
});
