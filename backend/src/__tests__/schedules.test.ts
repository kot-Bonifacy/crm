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

  // Drugiego pracownika tworzymy bezpośrednio w bazie — to fixture pod testy
  // wyjątków (oddzielony od employeeId, żeby asercje były niezależne).
  const created = await prisma.user.upsert({
    where: { email: 'sched-other@tatanga.eu' },
    update: {},
    create: {
      email: 'sched-other@tatanga.eu',
      passwordHash: 'x', // nie loguje się — tylko target dla schedules
      firstName: 'Other',
      lastName: 'Sched',
      role: 'EMPLOYEE',
      active: true,
    },
  });
  otherEmployeeId = created.id;
});

describe('schedules — tygodniowy grafik', () => {
  it('GET /schedules/:userId bez tokenu → 401', async () => {
    const res = await request(app).get(`/api/schedules/${employeeId}`);
    expect(res.status).toBe(401);
  });

  it('admin zapisuje pełen tygodniowy grafik z wieloma blokami w jednym dniu (200)', async () => {
    const res = await request(app)
      .put(`/api/schedules/${employeeId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        blocks: [
          { weekday: 1, startTime: '09:00', endTime: '13:00' },
          { weekday: 1, startTime: '15:00', endTime: '19:00' },
          { weekday: 2, startTime: '10:00', endTime: '18:00' },
        ],
      });
    expect(res.status).toBe(200);
    expect(res.body.userId).toBe(employeeId);
    expect(res.body.blocks).toHaveLength(3);
  });

  it('GET zwraca zapisany grafik posortowany po weekday i startTime', async () => {
    const res = await request(app)
      .get(`/api/schedules/${employeeId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.blocks).toHaveLength(3);
    expect(res.body.blocks[0].weekday).toBe(1);
    expect(res.body.blocks[0].startTime).toBe('09:00');
    expect(res.body.blocks[1].startTime).toBe('15:00');
    expect(res.body.blocks[2].weekday).toBe(2);
  });

  it('PUT zastępuje stary grafik (idempotentny komplet)', async () => {
    const res = await request(app)
      .put(`/api/schedules/${employeeId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        blocks: [{ weekday: 3, startTime: '08:00', endTime: '16:00' }],
      });
    expect(res.status).toBe(200);
    expect(res.body.blocks).toHaveLength(1);
    expect(res.body.blocks[0].weekday).toBe(3);
  });

  it('odrzuca nakładające się bloki w jednym dniu (400)', async () => {
    const res = await request(app)
      .put(`/api/schedules/${employeeId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        blocks: [
          { weekday: 1, startTime: '09:00', endTime: '13:00' },
          { weekday: 1, startTime: '12:00', endTime: '18:00' }, // overlap
        ],
      });
    expect(res.status).toBe(400);
  });

  it('odrzuca endTime <= startTime (400, walidacja zod)', async () => {
    const res = await request(app)
      .put(`/api/schedules/${employeeId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        blocks: [{ weekday: 1, startTime: '17:00', endTime: '09:00' }],
      });
    expect(res.status).toBe(400);
  });

  it('odrzuca zły format godziny (400)', async () => {
    const res = await request(app)
      .put(`/api/schedules/${employeeId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        blocks: [{ weekday: 1, startTime: '9:0', endTime: '17:00' }],
      });
    expect(res.status).toBe(400);
  });

  it('recepcja może edytować grafik (200)', async () => {
    const res = await request(app)
      .put(`/api/schedules/${otherEmployeeId}`)
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        blocks: [{ weekday: 4, startTime: '12:00', endTime: '20:00' }],
      });
    expect(res.status).toBe(200);
  });

  it('employee nie może edytować cudzego grafiku (403)', async () => {
    const res = await request(app)
      .put(`/api/schedules/${otherEmployeeId}`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ blocks: [] });
    expect(res.status).toBe(403);
  });

  it('employee widzi swój grafik (200), nie widzi cudzego (403)', async () => {
    const own = await request(app)
      .get(`/api/schedules/${employeeId}`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(own.status).toBe(200);

    const other = await request(app)
      .get(`/api/schedules/${otherEmployeeId}`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(other.status).toBe(403);
  });

  it('PUT na nieistniejącego pracownika → 404', async () => {
    const res = await request(app)
      .put('/api/schedules/999999')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ blocks: [] });
    expect(res.status).toBe(404);
  });
});
