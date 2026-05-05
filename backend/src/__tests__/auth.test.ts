import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';

const app = createApp();
const adminEmail = 'admin-test@tatanga.eu';
const adminPass = 'TestPass2026';

describe('auth', () => {
  it('login OK zwraca accessToken i ustawia refresh cookie', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: adminEmail, password: adminPass });

    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(adminEmail);
    expect(res.body.user.role).toBe('ADMIN');
    expect(typeof res.body.accessToken).toBe('string');
    const cookies = res.headers['set-cookie'] as unknown as string[] | undefined;
    expect(cookies?.some((c) => c.startsWith('crm_refresh='))).toBe(true);
  });

  it('login z błędnym hasłem zwraca 401', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: adminEmail, password: 'wrong-password' });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('GET /me bez tokenu zwraca 401', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
  });

  it('GET /me z poprawnym accessTokenem zwraca usera', async () => {
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: adminEmail, password: adminPass });
    const token = login.body.accessToken as string;

    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(adminEmail);
  });

  it('refresh wystawia nowy accessToken i rotuje cookie', async () => {
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: adminEmail, password: adminPass });
    const refreshCookie = (login.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('crm_refresh='),
    )!;

    const res = await request(app).post('/api/auth/refresh').set('Cookie', refreshCookie);
    expect(res.status).toBe(200);
    expect(typeof res.body.accessToken).toBe('string');

    const newCookies = res.headers['set-cookie'] as unknown as string[] | undefined;
    expect(newCookies?.some((c) => c.startsWith('crm_refresh='))).toBe(true);
  });
});
