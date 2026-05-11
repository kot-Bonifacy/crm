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
let svcAId = 0;
let svcBId = 0;
let clientId = 0;

// Stały zakres dat — odsuwamy 90 dni w przeszłość, żeby nie kolidować
// z innymi testami (które tworzą wizyty z startAt = dzisiaj+14d).
const FROM_ISO = '2025-09-01';
const TO_ISO = '2025-09-30';

function buildLocalDate(iso: string, hh: number, mm: number): Date {
  return new Date(`${iso}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`);
}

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

  // Dwie usługi testowe — różne ceny, żeby ranking miał deterministyczne wyniki.
  const svcA = await prisma.service.upsert({
    where: { id: 8810 },
    update: {},
    create: {
      id: 8810,
      name: 'Reports Hair Cut',
      durationMinutes: 30,
      price: '120.00',
      category: 'Fryzjer',
      active: true,
    },
  });
  svcAId = svcA.id;

  const svcB = await prisma.service.upsert({
    where: { id: 8811 },
    update: {},
    create: {
      id: 8811,
      name: 'Reports Manicure',
      durationMinutes: 45,
      price: '80.00',
      category: 'Kosmetyka',
      active: true,
    },
  });
  svcBId = svcB.id;

  const client = await prisma.client.upsert({
    where: { phone: '+48555444333' },
    update: { firstName: 'Reports', lastName: 'Client', anonymizedAt: null, locale: 'PL' },
    create: {
      firstName: 'Reports',
      lastName: 'Client',
      phone: '+48555444333',
      rodoConsent: true,
      rodoConsentAt: new Date(),
      searchKey: 'reports client',
      locale: 'PL',
    },
  });
  clientId = client.id;

  // Wyczyszczenie ewentualnych wizyt z poprzednich runów w tym oknie.
  await prisma.appointmentService.deleteMany({
    where: {
      appointment: {
        startAt: {
          gte: buildLocalDate(FROM_ISO, 0, 0),
          lte: buildLocalDate(TO_ISO, 23, 59),
        },
        clientId,
      },
    },
  });
  await prisma.appointment.deleteMany({
    where: {
      clientId,
      startAt: {
        gte: buildLocalDate(FROM_ISO, 0, 0),
        lte: buildLocalDate(TO_ISO, 23, 59),
      },
    },
  });

  type Fixture = {
    isoDate: string;
    hour: number;
    status: 'COMPLETED' | 'NO_SHOW' | 'CANCELLED';
    services: { serviceId: number; price: string; durationMinutes: number }[];
  };

  const fixtures: Fixture[] = [
    // 3× COMPLETED u employeeId — usługa A (3× 120 = 360 PLN)
    {
      isoDate: '2025-09-05',
      hour: 10,
      status: 'COMPLETED',
      services: [{ serviceId: svcAId, price: '120.00', durationMinutes: 30 }],
    },
    {
      isoDate: '2025-09-10',
      hour: 11,
      status: 'COMPLETED',
      services: [{ serviceId: svcAId, price: '120.00', durationMinutes: 30 }],
    },
    {
      isoDate: '2025-09-15',
      hour: 12,
      status: 'COMPLETED',
      services: [{ serviceId: svcAId, price: '120.00', durationMinutes: 30 }],
    },
    // 1× COMPLETED kombo A+B — 200 PLN (A=120 + B=80)
    {
      isoDate: '2025-09-20',
      hour: 13,
      status: 'COMPLETED',
      services: [
        { serviceId: svcAId, price: '120.00', durationMinutes: 30 },
        { serviceId: svcBId, price: '80.00', durationMinutes: 45 },
      ],
    },
    // 1× NO_SHOW (nie wchodzi do przychodu, ale liczony do no-show%)
    {
      isoDate: '2025-09-22',
      hour: 14,
      status: 'NO_SHOW',
      services: [{ serviceId: svcBId, price: '80.00', durationMinutes: 45 }],
    },
    // 1× CANCELLED — pomijany w przychodzie i w no-show
    {
      isoDate: '2025-09-25',
      hour: 15,
      status: 'CANCELLED',
      services: [{ serviceId: svcAId, price: '120.00', durationMinutes: 30 }],
    },
  ];

  for (const f of fixtures) {
    const startAt = buildLocalDate(f.isoDate, f.hour, 0);
    const totalDuration = f.services.reduce((s, x) => s + x.durationMinutes, 0);
    const totalPriceNum = f.services.reduce((s, x) => s + Number(x.price), 0);
    const endAt = new Date(startAt.getTime() + totalDuration * 60_000);

    await prisma.appointment.create({
      data: {
        clientId,
        employeeId,
        startAt,
        endAt,
        status: f.status,
        source: 'STAFF',
        totalDuration,
        totalPrice: totalPriceNum.toFixed(2),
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
});

describe('GET /api/reports/revenue', () => {
  it('zwraca przychód, no-show% i breakdown po dniach (admin)', async () => {
    const res = await request(app)
      .get(`/api/reports/revenue?from=${FROM_ISO}&to=${TO_ISO}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    // 4 wizyty COMPLETED: 3×120 + 1×200 = 560.00
    expect(res.body.totalRevenue).toBe('560.00');
    expect(res.body.appointmentsCount).toBe(4);
    expect(res.body.averageAppointmentValue).toBe('140.00'); // 560 / 4
    expect(res.body.noShowCount).toBe(1);
    // 1 NO_SHOW / (4 COMPLETED + 1 NO_SHOW) = 20.00
    expect(res.body.noShowRate).toBe('20.00');
    expect(res.body.from).toBe(FROM_ISO);
    expect(res.body.to).toBe(TO_ISO);
    expect(Array.isArray(res.body.byDay)).toBe(true);
    // Kalendarz wrzesień ma 30 dni — breakdown obejmuje cały przedział.
    expect(res.body.byDay).toHaveLength(30);
    // Dzień 2025-09-05 powinien mieć 1 wizytę i 120.00.
    const day05 = res.body.byDay.find((d: { date: string }) => d.date === '2025-09-05');
    expect(day05).toBeDefined();
    expect(day05.revenue).toBe('120.00');
    expect(day05.appointmentsCount).toBe(1);
    // Dzień bez wizyt — zerowy.
    const day01 = res.body.byDay.find((d: { date: string }) => d.date === '2025-09-01');
    expect(day01.revenue).toBe('0.00');
    expect(day01.appointmentsCount).toBe(0);
  });

  it('blokuje RECEPTION (403)', async () => {
    const res = await request(app)
      .get(`/api/reports/revenue?from=${FROM_ISO}&to=${TO_ISO}`)
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(403);
  });

  it('blokuje EMPLOYEE (403)', async () => {
    const res = await request(app)
      .get(`/api/reports/revenue?from=${FROM_ISO}&to=${TO_ISO}`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(403);
  });

  it('zwraca 401 bez tokena', async () => {
    const res = await request(app).get(
      `/api/reports/revenue?from=${FROM_ISO}&to=${TO_ISO}`,
    );
    expect(res.status).toBe(401);
  });

  it('400 przy odwróconym zakresie dat', async () => {
    const res = await request(app)
      .get(`/api/reports/revenue?from=${TO_ISO}&to=${FROM_ISO}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(400);
  });

  it('400 przy złym formacie daty', async () => {
    const res = await request(app)
      .get('/api/reports/revenue?from=2025/09/01&to=2025-09-30')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(400);
  });

  it('puste okno zwraca zera i noShowRate=null', async () => {
    const res = await request(app)
      .get('/api/reports/revenue?from=2024-01-01&to=2024-01-07')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.totalRevenue).toBe('0.00');
    expect(res.body.appointmentsCount).toBe(0);
    expect(res.body.averageAppointmentValue).toBe('0.00');
    expect(res.body.noShowCount).toBe(0);
    expect(res.body.noShowRate).toBeNull();
    expect(res.body.byDay).toHaveLength(7);
  });
});

describe('GET /api/reports/top-services', () => {
  it('rankuje po przychodzie (admin)', async () => {
    const res = await request(app)
      .get(`/api/reports/top-services?from=${FROM_ISO}&to=${TO_ISO}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(2);
    // Reports Hair Cut: 4 pozycje (3 solo + 1 w kombo) × 120 = 480.00
    expect(res.body.items[0].serviceId).toBe(svcAId);
    expect(res.body.items[0].count).toBe(4);
    expect(res.body.items[0].revenue).toBe('480.00');
    expect(res.body.items[0].category).toBe('Fryzjer');
    // Reports Manicure: 1 pozycja w kombo × 80 = 80.00 (NO_SHOW i CANCELLED nie liczone)
    expect(res.body.items[1].serviceId).toBe(svcBId);
    expect(res.body.items[1].count).toBe(1);
    expect(res.body.items[1].revenue).toBe('80.00');
  });

  it('respektuje parametr limit=1', async () => {
    const res = await request(app)
      .get(`/api/reports/top-services?from=${FROM_ISO}&to=${TO_ISO}&limit=1`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].serviceId).toBe(svcAId);
  });

  it('blokuje non-admin (403)', async () => {
    const res = await request(app)
      .get(`/api/reports/top-services?from=${FROM_ISO}&to=${TO_ISO}`)
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(403);
  });
});

describe('GET /api/reports/employees-performance', () => {
  it('zwraca per pracownik liczbę wizyt, przychód i no-show%', async () => {
    const res = await request(app)
      .get(`/api/reports/employees-performance?from=${FROM_ISO}&to=${TO_ISO}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBeGreaterThanOrEqual(1);
    const me = res.body.items.find(
      (i: { userId: number }) => i.userId === employeeId,
    );
    expect(me).toBeDefined();
    expect(me.appointmentsCount).toBe(4);
    expect(me.revenue).toBe('560.00');
    expect(me.averageAppointmentValue).toBe('140.00');
    expect(me.noShowCount).toBe(1);
    expect(me.noShowRate).toBe('20.00');
  });

  it('blokuje EMPLOYEE (403)', async () => {
    const res = await request(app)
      .get(`/api/reports/employees-performance?from=${FROM_ISO}&to=${TO_ISO}`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(403);
  });
});

describe('GET /api/reports/export', () => {
  it('eksportuje CSV z BOMem i wszystkimi wizytami z przedziału', async () => {
    const res = await request(app)
      .get(`/api/reports/export?from=${FROM_ISO}&to=${TO_ISO}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toContain('wizyty_2025-09-01_2025-09-30.csv');
    const text = res.text as string;
    // BOM na początku.
    expect(text.charCodeAt(0)).toBe(0xfeff);
    // 1 nagłówek + 6 wizyt (4 COMPLETED + 1 NO_SHOW + 1 CANCELLED).
    const lines = text.split(/\r\n/).filter((l) => l.length > 0);
    expect(lines).toHaveLength(7);
    // Nagłówek po polsku.
    expect(lines[0]).toContain('data');
    expect(lines[0]).toContain('pracownik');
    expect(lines[0]).toContain('status');
    // Sprawdź że status COMPLETED i CANCELLED się pojawiają.
    expect(text).toContain('COMPLETED');
    expect(text).toContain('CANCELLED');
    expect(text).toContain('NO_SHOW');
    // Klient z imieniem
    expect(text).toContain('Reports Client');
  });

  it('blokuje non-admin (403)', async () => {
    const res = await request(app)
      .get(`/api/reports/export?from=${FROM_ISO}&to=${TO_ISO}`)
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(403);
  });
});
