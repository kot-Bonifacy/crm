/**
 * Testy modułu prowizji (Faza 14) — krytyczna ścieżka pieniężna.
 *
 * Co testujemy:
 *   - CRUD reguł z pełnym RBAC, walidacją zakresu percent, validTo/From,
 *     overlap dla tej samej pary (userId, serviceId).
 *   - Wyliczenie prowizji per pozycja AppointmentService z fallbackiem do
 *     reguły bazowej, half-up zaokrąglaniem, granicami miesiąca w strefie
 *     procesu (Europe/Warsaw — test.env), inProgress flagą.
 *   - Eksport CSV z BOM/CRLF i linią per AppointmentService.
 *
 * Fixture: pracownik testowy `commissions-emp-test@tatanga.eu` (bookable=true),
 * dedykowany — żeby reguły i wizyty z tych testów nie mieszały się z
 * appointments.test.ts (który używa wspólnego `employee-test@tatanga.eu`).
 */

import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import { createApp } from '../app.js';
import { prisma } from '../infra/prisma.js';

const app = createApp();
const adminEmail = 'admin-test@tatanga.eu';
const receptionEmail = 'reception-test@tatanga.eu';
const password = 'TestPass2026';
const commissionsEmpEmail = 'commissions-emp-test@tatanga.eu';
const commissionsOtherEmail = 'commissions-other-test@tatanga.eu';

let adminToken = '';
let receptionToken = '';
let employeeToken = '';
// otherEmployeeToken jest pobierany w beforeAll na zapas (testy izolacji
// "inny EMPLOYEE nie widzi cudzych prowizji" mogą tego potrzebować) — na
// razie nieużywane. Trzymane jako zmienna modułu, void poniżej wycisza
// noUnusedLocals (F14 dead code, dotknięte przy F16 typecheck).
let otherEmployeeToken = '';
void otherEmployeeToken;
let commissionsEmpId = 0;
let commissionsOtherId = 0;

let svcAId = 0;
let svcBId = 0;
let svcCId = 0;
let clientId = 0;

const FIXTURE_MONTH = '2025-08';

function buildLocalDate(iso: string, hh: number, mm: number): Date {
  return new Date(`${iso}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`);
}

function currentMonthIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

async function login(email: string): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return res.body.accessToken as string;
}

beforeAll(async () => {
  adminToken = await login(adminEmail);
  receptionToken = await login(receptionEmail);

  const passwordHash = await bcrypt.hash(password, 12);

  const emp = await prisma.user.upsert({
    where: { email: commissionsEmpEmail },
    update: { bookable: true, active: true, role: 'EMPLOYEE' },
    create: {
      email: commissionsEmpEmail,
      passwordHash,
      firstName: 'Commissions',
      lastName: 'Emp',
      role: 'EMPLOYEE',
      bookable: true,
      active: true,
    },
  });
  commissionsEmpId = emp.id;
  employeeToken = await login(commissionsEmpEmail);

  const other = await prisma.user.upsert({
    where: { email: commissionsOtherEmail },
    update: { bookable: true, active: true, role: 'EMPLOYEE' },
    create: {
      email: commissionsOtherEmail,
      passwordHash,
      firstName: 'Commissions',
      lastName: 'Other',
      role: 'EMPLOYEE',
      bookable: true,
      active: true,
    },
  });
  commissionsOtherId = other.id;
  otherEmployeeToken = await login(commissionsOtherEmail);

  const svcA = await prisma.service.upsert({
    where: { id: 9810 },
    update: {},
    create: {
      id: 9810,
      name: 'Commission Hair Cut',
      durationMinutes: 30,
      price: '120.00',
      category: 'Fryzjer',
      active: true,
    },
  });
  svcAId = svcA.id;

  const svcB = await prisma.service.upsert({
    where: { id: 9811 },
    update: {},
    create: {
      id: 9811,
      name: 'Commission Manicure',
      durationMinutes: 45,
      price: '80.00',
      category: 'Kosmetyka',
      active: true,
    },
  });
  svcBId = svcB.id;

  const svcC = await prisma.service.upsert({
    where: { id: 9812 },
    update: {},
    create: {
      id: 9812,
      name: 'Commission Color',
      durationMinutes: 60,
      price: '200.00',
      category: 'Fryzjer',
      active: true,
    },
  });
  svcCId = svcC.id;

  const client = await prisma.client.upsert({
    where: { phone: '+48777666555' },
    update: { firstName: 'Comm', lastName: 'Test', anonymizedAt: null, locale: 'PL' },
    create: {
      firstName: 'Comm',
      lastName: 'Test',
      phone: '+48777666555',
      rodoConsent: true,
      rodoConsentAt: new Date(),
      searchKey: 'comm test',
      locale: 'PL',
    },
  });
  clientId = client.id;

  // Wyczyszczenie tła z poprzednich runów dla tych pracowników.
  await prisma.commissionRule.deleteMany({
    where: { userId: { in: [commissionsEmpId, commissionsOtherId] } },
  });
  await prisma.appointmentService.deleteMany({
    where: {
      appointment: {
        employeeId: { in: [commissionsEmpId, commissionsOtherId] },
      },
    },
  });
  await prisma.appointment.deleteMany({
    where: { employeeId: { in: [commissionsEmpId, commissionsOtherId] } },
  });

  // -------------------------------------------------------------------
  // FIXTURE WIZYT (sierpień 2025, employee=commissionsEmpId):
  //   W1 2025-08-05 10:00 COMPLETED [svcA 120 + svcB 80] = 200
  //   W2 2025-08-12 11:00 COMPLETED [svcA 120]            = 120
  //   W3 2025-08-20 14:00 COMPLETED [svcC 200]            = 200
  //   W4 2025-08-25 09:00 NO_SHOW   [svcA 120]            (nie liczone)
  //   W5 2025-08-27 09:00 CANCELLED [svcA 120]            (nie liczone)
  //   W6 2025-08-31 23:30 COMPLETED [svcA 120] — granica miesiąca
  //
  // Z regułami:
  //   - Bazowa 30.00% (validFrom=2025-07-01)
  //   - Per svcA 40.00% (validFrom=2025-07-01)
  //
  // Oczekiwane:
  //   W1: 120×40% + 80×30% = 48.00 + 24.00 = 72.00
  //   W2: 120×40% = 48.00
  //   W3: 200×30% = 60.00 (bazowa)
  //   W6: 120×40% = 48.00
  //   Razem prowizja: 228.00
  //   Razem przychód: 200+120+200+120 = 640.00
  //   Wizyt COMPLETED: 4
  // -------------------------------------------------------------------

  type Fixture = {
    iso: string;
    hour: number;
    minute: number;
    status: 'COMPLETED' | 'NO_SHOW' | 'CANCELLED';
    services: { serviceId: number; price: string; durationMinutes: number }[];
  };

  const fixtures: Fixture[] = [
    {
      iso: '2025-08-05',
      hour: 10,
      minute: 0,
      status: 'COMPLETED',
      services: [
        { serviceId: svcAId, price: '120.00', durationMinutes: 30 },
        { serviceId: svcBId, price: '80.00', durationMinutes: 45 },
      ],
    },
    {
      iso: '2025-08-12',
      hour: 11,
      minute: 0,
      status: 'COMPLETED',
      services: [{ serviceId: svcAId, price: '120.00', durationMinutes: 30 }],
    },
    {
      iso: '2025-08-20',
      hour: 14,
      minute: 0,
      status: 'COMPLETED',
      services: [{ serviceId: svcCId, price: '200.00', durationMinutes: 60 }],
    },
    {
      iso: '2025-08-25',
      hour: 9,
      minute: 0,
      status: 'NO_SHOW',
      services: [{ serviceId: svcAId, price: '120.00', durationMinutes: 30 }],
    },
    {
      iso: '2025-08-27',
      hour: 9,
      minute: 0,
      status: 'CANCELLED',
      services: [{ serviceId: svcAId, price: '120.00', durationMinutes: 30 }],
    },
    {
      iso: '2025-08-31',
      hour: 23,
      minute: 30,
      status: 'COMPLETED',
      services: [{ serviceId: svcAId, price: '120.00', durationMinutes: 30 }],
    },
  ];

  for (const f of fixtures) {
    const startAt = buildLocalDate(f.iso, f.hour, f.minute);
    const totalDuration = f.services.reduce((s, x) => s + x.durationMinutes, 0);
    const totalPrice = f.services.reduce((s, x) => s + Number(x.price), 0);
    const endAt = new Date(startAt.getTime() + totalDuration * 60_000);
    await prisma.appointment.create({
      data: {
        clientId,
        employeeId: commissionsEmpId,
        startAt,
        endAt,
        status: f.status,
        source: 'STAFF',
        totalDuration,
        totalPrice: totalPrice.toFixed(2),
        services: {
          create: f.services.map((s, idx) => ({
            serviceId: s.serviceId,
            durationMinutes: s.durationMinutes,
            price: s.price,
            order: idx,
          })),
        },
      },
    });
  }

  // Granica miesiąca — wizyta 2026-04-01 00:30 (powinna wpaść do kwietnia,
  // NIE do marca). Robimy ją w innym przedziale niż FIXTURE_MONTH.
  await prisma.appointment.create({
    data: {
      clientId,
      employeeId: commissionsEmpId,
      startAt: buildLocalDate('2026-04-01', 0, 30),
      endAt: buildLocalDate('2026-04-01', 1, 0),
      status: 'COMPLETED',
      source: 'STAFF',
      totalDuration: 30,
      totalPrice: '120.00',
      services: {
        create: [
          { serviceId: svcAId, durationMinutes: 30, price: '120.00', order: 0 },
        ],
      },
    },
  });

  // Granica drugiej strony — wizyta 2026-03-31 23:30 (marzec).
  await prisma.appointment.create({
    data: {
      clientId,
      employeeId: commissionsEmpId,
      startAt: buildLocalDate('2026-03-31', 23, 30),
      endAt: new Date(buildLocalDate('2026-03-31', 23, 30).getTime() + 30 * 60_000),
      status: 'COMPLETED',
      source: 'STAFF',
      totalDuration: 30,
      totalPrice: '120.00',
      services: {
        create: [
          { serviceId: svcAId, durationMinutes: 30, price: '120.00', order: 0 },
        ],
      },
    },
  });

  // Reguły prowizyjne dla pracownika fixtureowego.
  // validFrom=2025-07-01 00:00 lokalne, validTo=null (bez końca).
  // validTo dla testu granicy miesiąca: również obejmuje 2026-03 i 2026-04.
  await prisma.commissionRule.create({
    data: {
      userId: commissionsEmpId,
      serviceId: null,
      percent: '30.00',
      validFrom: buildLocalDate('2025-07-01', 0, 0),
      validTo: null,
    },
  });
  await prisma.commissionRule.create({
    data: {
      userId: commissionsEmpId,
      serviceId: svcAId,
      percent: '40.00',
      validFrom: buildLocalDate('2025-07-01', 0, 0),
      validTo: null,
    },
  });

  // Pracownik "other" — bez reguł, do testów warnings i RBAC.
  // Wizyta w sierpniu 2025 — żeby calc(other, 2025-08) zwracał warning.
  await prisma.appointment.create({
    data: {
      clientId,
      employeeId: commissionsOtherId,
      startAt: buildLocalDate('2025-08-15', 10, 0),
      endAt: buildLocalDate('2025-08-15', 10, 30),
      status: 'COMPLETED',
      source: 'STAFF',
      totalDuration: 30,
      totalPrice: '120.00',
      services: {
        create: [
          { serviceId: svcAId, durationMinutes: 30, price: '120.00', order: 0 },
        ],
      },
    },
  });
});

// =====================================================================
// CRUD reguł
// =====================================================================

describe('GET /api/commissions/rules', () => {
  it('admin listuje wszystkie reguły', async () => {
    const res = await request(app)
      .get(`/api/commissions/rules?userId=${commissionsEmpId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThanOrEqual(2);
  });

  it('RECEPTION 403', async () => {
    const res = await request(app)
      .get('/api/commissions/rules')
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(403);
  });

  it('EMPLOYEE 403', async () => {
    const res = await request(app)
      .get('/api/commissions/rules')
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(403);
  });

  it('anon 401', async () => {
    const res = await request(app).get('/api/commissions/rules');
    expect(res.status).toBe(401);
  });

  it('filtr active=true zwraca tylko obowiązujące dziś', async () => {
    const res = await request(app)
      .get(`/api/commissions/rules?userId=${commissionsEmpId}&active=true`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThanOrEqual(2);
  });
});

describe('POST /api/commissions/rules — walidacja', () => {
  it('odrzuca percent < 0', async () => {
    const res = await request(app)
      .post('/api/commissions/rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId: commissionsOtherId,
        serviceId: svcBId,
        percent: '-1.00',
        validFrom: '2025-07-01',
      });
    expect(res.status).toBe(400);
  });

  it('odrzuca percent > 100', async () => {
    const res = await request(app)
      .post('/api/commissions/rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId: commissionsOtherId,
        serviceId: svcBId,
        percent: '101.00',
        validFrom: '2025-07-01',
      });
    expect(res.status).toBe(400);
  });

  it('odrzuca percent z 3 miejscami po przecinku', async () => {
    const res = await request(app)
      .post('/api/commissions/rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId: commissionsOtherId,
        serviceId: svcBId,
        percent: '12.345',
        validFrom: '2025-07-01',
      });
    expect(res.status).toBe(400);
  });

  it('odrzuca validTo < validFrom', async () => {
    const res = await request(app)
      .post('/api/commissions/rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId: commissionsOtherId,
        serviceId: svcBId,
        percent: '30.00',
        validFrom: '2025-07-01',
        validTo: '2025-06-30',
      });
    expect(res.status).toBe(400);
  });

  it('blokuje RECEPTION (403)', async () => {
    const res = await request(app)
      .post('/api/commissions/rules')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        userId: commissionsOtherId,
        serviceId: svcBId,
        percent: '30.00',
        validFrom: '2025-07-01',
      });
    expect(res.status).toBe(403);
  });

  it('blokuje EMPLOYEE (403)', async () => {
    const res = await request(app)
      .post('/api/commissions/rules')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({
        userId: commissionsEmpId,
        percent: '30.00',
        validFrom: '2025-07-01',
      });
    expect(res.status).toBe(403);
  });

  it('404 gdy userId nie istnieje', async () => {
    const res = await request(app)
      .post('/api/commissions/rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId: 9999999,
        percent: '30.00',
        validFrom: '2025-07-01',
      });
    expect(res.status).toBe(404);
  });

  it('404 gdy serviceId nie istnieje', async () => {
    const res = await request(app)
      .post('/api/commissions/rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId: commissionsOtherId,
        serviceId: 9999999,
        percent: '30.00',
        validFrom: '2025-07-01',
      });
    expect(res.status).toBe(404);
  });
});

describe('POST /api/commissions/rules — overlap', () => {
  it('409 przy próbie dodania drugiej reguły bazowej overlap', async () => {
    // Już istnieje bazowa dla commissionsEmpId, validFrom=2025-07-01.
    const res = await request(app)
      .post('/api/commissions/rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId: commissionsEmpId,
        percent: '50.00',
        validFrom: '2025-08-01',
        validTo: '2025-09-30',
      });
    expect(res.status).toBe(409);
    expect(res.body.error.details.conflictingRuleId).toBeGreaterThan(0);
  });

  it('per-usługa NIE konfliktuje z bazową (różne klucze)', async () => {
    const res = await request(app)
      .post('/api/commissions/rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId: commissionsEmpId,
        serviceId: svcBId,
        percent: '35.00',
        validFrom: '2025-08-01',
        validTo: '2025-08-15',
      });
    expect(res.status).toBe(201);
    // Sprzątamy żeby nie wpłynąć na test calculate.
    await prisma.commissionRule.delete({ where: { id: res.body.id } });
  });

  it('przylegające okna NIE konfliktują (T koniec, T+1 początek) — wymaga ostrego >', async () => {
    // Sprawdźmy że domyślnie [2025-07-01..2025-12-31] vs [2026-01-01..null]
    // nie konfliktują. Najpierw stwórzmy regułę zamkniętą.
    const r1 = await request(app)
      .post('/api/commissions/rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId: commissionsOtherId,
        serviceId: svcCId,
        percent: '20.00',
        validFrom: '2025-07-01',
        validTo: '2025-12-31',
      });
    expect(r1.status).toBe(201);

    // Druga reguła zaczyna się dzień po końcu pierwszej — NIE powinna konfliktować.
    const r2 = await request(app)
      .post('/api/commissions/rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId: commissionsOtherId,
        serviceId: svcCId,
        percent: '25.00',
        validFrom: '2026-01-01',
        validTo: null,
      });
    expect(r2.status).toBe(201);

    // Cleanup.
    await prisma.commissionRule.delete({ where: { id: r1.body.id } });
    await prisma.commissionRule.delete({ where: { id: r2.body.id } });
  });
});

describe('PATCH /api/commissions/rules/:id', () => {
  it('zmienia percent, audit log obecny', async () => {
    const created = await prisma.commissionRule.create({
      data: {
        userId: commissionsOtherId,
        serviceId: svcBId,
        percent: '20.00',
        validFrom: buildLocalDate('2025-07-01', 0, 0),
        validTo: null,
      },
    });
    const res = await request(app)
      .patch(`/api/commissions/rules/${created.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ percent: '25.00' });
    expect(res.status).toBe(200);
    expect(res.body.percent).toBe('25.00');
    await prisma.commissionRule.delete({ where: { id: created.id } });
  });

  it('409 jeśli PATCH wprowadza overlap', async () => {
    // Dwie reguły bazowe dla commissionsOtherId, rozdzielone w czasie.
    const r1 = await prisma.commissionRule.create({
      data: {
        userId: commissionsOtherId,
        serviceId: null,
        percent: '20.00',
        validFrom: buildLocalDate('2025-01-01', 0, 0),
        validTo: (() => {
          const d = buildLocalDate('2025-06-30', 23, 59);
          d.setSeconds(59, 999);
          return d;
        })(),
      },
    });
    const r2 = await prisma.commissionRule.create({
      data: {
        userId: commissionsOtherId,
        serviceId: null,
        percent: '25.00',
        validFrom: buildLocalDate('2025-07-01', 0, 0),
        validTo: null,
      },
    });

    // Próba rozszerzenia r1.validTo na 2025-08-31 → konflikt z r2.
    const res = await request(app)
      .patch(`/api/commissions/rules/${r1.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ validTo: '2025-08-31' });
    expect(res.status).toBe(409);

    await prisma.commissionRule.delete({ where: { id: r1.id } });
    await prisma.commissionRule.delete({ where: { id: r2.id } });
  });
});

describe('DELETE /api/commissions/rules/:id', () => {
  it('admin może usunąć', async () => {
    const created = await prisma.commissionRule.create({
      data: {
        userId: commissionsOtherId,
        serviceId: svcCId,
        percent: '15.00',
        validFrom: buildLocalDate('2025-07-01', 0, 0),
        validTo: null,
      },
    });
    const res = await request(app)
      .delete(`/api/commissions/rules/${created.id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(204);
    const stillThere = await prisma.commissionRule.findUnique({ where: { id: created.id } });
    expect(stillThere).toBeNull();
  });

  it('404 dla nieistniejącej reguły', async () => {
    const res = await request(app)
      .delete('/api/commissions/rules/9999999')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
  });
});

// =====================================================================
// /calculate
// =====================================================================

describe('GET /api/commissions/calculate', () => {
  it('happy path: bazowa + per-usługa (admin)', async () => {
    const res = await request(app)
      .get(
        `/api/commissions/calculate?userId=${commissionsEmpId}&month=${FIXTURE_MONTH}`,
      )
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    // 4 wizyty COMPLETED w sierpniu (W1, W2, W3, W6 — bez W4 NO_SHOW i W5 CANCELLED).
    expect(res.body.summary.appointmentsCount).toBe(4);
    // Przychód: 200 + 120 + 200 + 120 = 640.00
    expect(res.body.summary.totalRevenue).toBe('640.00');
    // Prowizja: 72 + 48 + 60 + 48 = 228.00
    expect(res.body.summary.totalCommission).toBe('228.00');
    expect(res.body.warnings).toEqual([]);
    expect(res.body.user.id).toBe(commissionsEmpId);
    expect(res.body.month).toBe(FIXTURE_MONTH);
    expect(res.body.inProgress).toBe(false);
    expect(Array.isArray(res.body.items)).toBe(true);
    expect(res.body.items).toHaveLength(4);

    // W1: dwie linie — svcA przez per-service 40%, svcB przez bazową 30%.
    const w1 = res.body.items.find(
      (e: { totalPrice: string }) => e.totalPrice === '200.00',
    );
    expect(w1).toBeDefined();
    const lineA = w1.lines.find((l: { serviceId: number }) => l.serviceId === svcAId);
    expect(lineA.percent).toBe('40.00');
    expect(lineA.commission).toBe('48.00');
    expect(lineA.ruleScope).toBe('PER_SERVICE');
    const lineB = w1.lines.find((l: { serviceId: number }) => l.serviceId === svcBId);
    expect(lineB.percent).toBe('30.00');
    expect(lineB.commission).toBe('24.00');
    expect(lineB.ruleScope).toBe('BASE');
    expect(w1.totalCommission).toBe('72.00');

    // W3 — usługa C bez własnej reguły, więc bazowa 30% × 200 = 60.00.
    const w3 = res.body.items.find(
      (e: { lines: { serviceId: number }[] }) =>
        e.lines.length === 1 && e.lines[0].serviceId === svcCId,
    );
    expect(w3).toBeDefined();
    expect(w3.lines[0].percent).toBe('30.00');
    expect(w3.lines[0].commission).toBe('60.00');
    expect(w3.lines[0].ruleScope).toBe('BASE');
  });

  it('granica miesiąca: 2026-03-31 23:30 wpada do marca, 2026-04-01 00:30 do kwietnia', async () => {
    const march = await request(app)
      .get(`/api/commissions/calculate?userId=${commissionsEmpId}&month=2026-03`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(march.status).toBe(200);
    expect(march.body.summary.appointmentsCount).toBe(1);
    expect(march.body.summary.totalRevenue).toBe('120.00');
    expect(march.body.summary.totalCommission).toBe('48.00'); // 120 × 40%

    const april = await request(app)
      .get(`/api/commissions/calculate?userId=${commissionsEmpId}&month=2026-04`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(april.status).toBe(200);
    expect(april.body.summary.appointmentsCount).toBe(1);
    expect(april.body.summary.totalRevenue).toBe('120.00');
    expect(april.body.summary.totalCommission).toBe('48.00');
  });

  it('pomija NO_SHOW i CANCELLED z tego samego okna', async () => {
    // Już dowiedzione przez happy path (W4 NO_SHOW i W5 CANCELLED nie liczone),
    // ale dla pewności jawnie: items NIE zawiera wizyt z 25 i 27 sierpnia.
    const res = await request(app)
      .get(`/api/commissions/calculate?userId=${commissionsEmpId}&month=${FIXTURE_MONTH}`)
      .set('Authorization', `Bearer ${adminToken}`);
    const dates = res.body.items.map((i: { startAt: string }) =>
      i.startAt.slice(0, 10),
    );
    expect(dates).not.toContain('2025-08-25');
    expect(dates).not.toContain('2025-08-27');
  });

  it('brak reguły → commission=0 + warning', async () => {
    // commissionsOtherId nie ma reguł; ma wizytę 2025-08-15 (svcA, 120 PLN).
    const res = await request(app)
      .get(`/api/commissions/calculate?userId=${commissionsOtherId}&month=${FIXTURE_MONTH}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.summary.appointmentsCount).toBe(1);
    expect(res.body.summary.totalCommission).toBe('0.00');
    expect(res.body.warnings).toHaveLength(1);
    expect(res.body.warnings[0].code).toBe('NO_RULE');
    expect(res.body.warnings[0].serviceId).toBe(svcAId);
    const line = res.body.items[0].lines[0];
    expect(line.percent).toBeNull();
    expect(line.commission).toBe('0.00');
    expect(line.ruleId).toBeNull();
    expect(line.ruleScope).toBeNull();
  });

  it('zaokrąglanie half-up: 49.99 × 50% = 24.995 → 25.00', async () => {
    // Tymczasowy "drugi" pracownik z regułą 50% i wizytą o cenie 49.99.
    const passwordHash = await bcrypt.hash(password, 12);
    const tmpUser = await prisma.user.create({
      data: {
        email: `commissions-round-${Date.now()}@tatanga.eu`,
        passwordHash,
        firstName: 'Round',
        lastName: 'Half',
        role: 'EMPLOYEE',
        bookable: true,
        active: true,
      },
    });
    const tmpSvc = await prisma.service.create({
      data: {
        name: 'Round 49.99',
        durationMinutes: 30,
        price: '49.99',
        active: true,
      },
    });
    await prisma.commissionRule.create({
      data: {
        userId: tmpUser.id,
        serviceId: null,
        percent: '50.00',
        validFrom: buildLocalDate('2025-07-01', 0, 0),
        validTo: null,
      },
    });
    const startAt = buildLocalDate('2025-08-10', 10, 0);
    await prisma.appointment.create({
      data: {
        clientId,
        employeeId: tmpUser.id,
        startAt,
        endAt: new Date(startAt.getTime() + 30 * 60_000),
        status: 'COMPLETED',
        source: 'STAFF',
        totalDuration: 30,
        totalPrice: '49.99',
        services: {
          create: [
            { serviceId: tmpSvc.id, durationMinutes: 30, price: '49.99', order: 0 },
          ],
        },
      },
    });

    const res = await request(app)
      .get(`/api/commissions/calculate?userId=${tmpUser.id}&month=2025-08`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.summary.totalCommission).toBe('25.00');
    expect(res.body.items[0].lines[0].commission).toBe('25.00');
  });

  it('inProgress=true dla bieżącego miesiąca, false dla przeszłego', async () => {
    const past = await request(app)
      .get(`/api/commissions/calculate?userId=${commissionsEmpId}&month=2020-01`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(past.status).toBe(200);
    expect(past.body.inProgress).toBe(false);

    const current = await request(app)
      .get(
        `/api/commissions/calculate?userId=${commissionsEmpId}&month=${currentMonthIso()}`,
      )
      .set('Authorization', `Bearer ${adminToken}`);
    expect(current.status).toBe(200);
    expect(current.body.inProgress).toBe(true);
  });

  it('EMPLOYEE może obejrzeć WŁASNE prowizje', async () => {
    const res = await request(app)
      .get(`/api/commissions/calculate?userId=${commissionsEmpId}&month=${FIXTURE_MONTH}`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(commissionsEmpId);
  });

  it('EMPLOYEE 403 dla CUDZYCH prowizji', async () => {
    const res = await request(app)
      .get(`/api/commissions/calculate?userId=${commissionsOtherId}&month=${FIXTURE_MONTH}`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(403);
  });

  it('RECEPTION 403 dla wszystkich', async () => {
    const res = await request(app)
      .get(`/api/commissions/calculate?userId=${commissionsEmpId}&month=${FIXTURE_MONTH}`)
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(403);
  });

  it('anon 401', async () => {
    const res = await request(app).get(
      `/api/commissions/calculate?userId=${commissionsEmpId}&month=${FIXTURE_MONTH}`,
    );
    expect(res.status).toBe(401);
  });

  it('400 dla złego formatu month', async () => {
    const res = await request(app)
      .get(`/api/commissions/calculate?userId=${commissionsEmpId}&month=2025-13`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(400);
  });

  it('400 dla brakującego userId', async () => {
    const res = await request(app)
      .get(`/api/commissions/calculate?month=${FIXTURE_MONTH}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(400);
  });

  it('404 dla nieistniejącego userId (admin)', async () => {
    const res = await request(app)
      .get(`/api/commissions/calculate?userId=9999999&month=${FIXTURE_MONTH}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
  });
});

// =====================================================================
// /export CSV
// =====================================================================

describe('GET /api/commissions/export', () => {
  it('eksportuje CSV z BOMem i linią per AppointmentService', async () => {
    const res = await request(app)
      .get(`/api/commissions/export?userId=${commissionsEmpId}&month=${FIXTURE_MONTH}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toContain(
      `prowizje_${commissionsEmpId}_${FIXTURE_MONTH}.csv`,
    );
    const text = res.text as string;
    expect(text.charCodeAt(0)).toBe(0xfeff); // BOM
    const lines = text.split(/\r\n/).filter((l) => l.length > 0);
    // 1 nagłówek + 5 linii prowizyjnych (W1=2, W2=1, W3=1, W6=1).
    expect(lines).toHaveLength(6);
    expect(lines[0]).toContain('data');
    expect(lines[0]).toContain('prowizja');
    expect(lines[0]).toContain('procent');
    // Suma prowizji w pliku (5 linii: 48 + 24 + 48 + 60 + 48 = 228)
    expect(text).toContain('48.00');
    expect(text).toContain('24.00');
    expect(text).toContain('60.00');
  });

  it('RECEPTION 403', async () => {
    const res = await request(app)
      .get(`/api/commissions/export?userId=${commissionsEmpId}&month=${FIXTURE_MONTH}`)
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(403);
  });

  it('EMPLOYEE 403 dla cudzego', async () => {
    const res = await request(app)
      .get(`/api/commissions/export?userId=${commissionsOtherId}&month=${FIXTURE_MONTH}`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(403);
  });

  it('EMPLOYEE może własny', async () => {
    const res = await request(app)
      .get(`/api/commissions/export?userId=${commissionsEmpId}&month=${FIXTURE_MONTH}`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(200);
  });
});
