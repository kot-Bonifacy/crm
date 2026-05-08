import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';

const app = createApp();
const adminEmail = 'admin-test@tatanga.eu';
const employeeEmail = 'employee-test@tatanga.eu';
const password = 'TestPass2026';

let adminToken = '';
let employeeToken = '';

async function login(email: string): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return res.body.accessToken as string;
}

beforeAll(async () => {
  adminToken = await login(adminEmail);
  employeeToken = await login(employeeEmail);
});

describe('services CRUD (admin)', () => {
  let createdId = 0;

  it('GET /services bez tokenu → 401', async () => {
    const res = await request(app).get('/api/services');
    expect(res.status).toBe(401);
  });

  it('admin tworzy usługę (201)', async () => {
    const res = await request(app)
      .post('/api/services')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Test usługa',
        description: 'opis',
        durationMinutes: 45,
        price: '99.50',
        category: 'Fryzjer',
      });
    expect(res.status).toBe(201);
    expect(res.body.id).toBeGreaterThan(0);
    expect(res.body.price).toBe('99.50');
    expect(res.body.active).toBe(true);
    createdId = res.body.id;
  });

  it('employee nie może tworzyć usługi (403)', async () => {
    const res = await request(app)
      .post('/api/services')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ name: 'X', durationMinutes: 30, price: '10' });
    expect(res.status).toBe(403);
  });

  it('konflikt nazwy aktywnej usługi (409)', async () => {
    const res = await request(app)
      .post('/api/services')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Test usługa', durationMinutes: 30, price: '10' });
    expect(res.status).toBe(409);
  });

  it('walidacja: cena ujemna → 400', async () => {
    const res = await request(app)
      .post('/api/services')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Inna', durationMinutes: 30, price: '-5' });
    expect(res.status).toBe(400);
  });

  it('admin edytuje usługę', async () => {
    const res = await request(app)
      .patch(`/api/services/${createdId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ price: '110.00', durationMinutes: 60 });
    expect(res.status).toBe(200);
    expect(res.body.price).toBe('110.00');
    expect(res.body.durationMinutes).toBe(60);
  });

  it('admin dezaktywuje (DELETE) i aktywuje', async () => {
    const del = await request(app)
      .delete(`/api/services/${createdId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(del.status).toBe(200);
    expect(del.body.active).toBe(false);

    const act = await request(app)
      .post(`/api/services/${createdId}/activate`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(act.status).toBe(200);
    expect(act.body.active).toBe(true);
  });

  it('employee może odczytać listę (200)', async () => {
    const res = await request(app)
      .get('/api/services')
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);
  });
});
