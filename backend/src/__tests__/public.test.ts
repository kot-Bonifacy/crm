import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { prisma } from '../infra/prisma.js';

const app = createApp();

let bookableEmployeeId = 0;
let secondEmployeeId = 0;
let unbookableUserId = 0; // RECEPTION bez bookable
let serviceAId = 0; // 30 min
let serviceBId = 0; // 60 min
let serviceCId = 0; // 45 min — tylko secondEmployee
let serviceInactiveId = 0;

/**
 * Wybiera dzień (czwartek) za co najmniej tydzień, żeby uniknąć kolizji
 * z fixture'ami testów `appointments.test.ts` (środa) i mieć rezerwę
 * czasu (MIN_LEAD_TIME_MINUTES=60). Czwartek = weekday 4.
 */
function nextThursdayISO(): string {
  const d = new Date();
  d.setDate(d.getDate() + ((11 - d.getDay()) % 7) + 7); // co najmniej 8 dni naprzód, czwartek
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

beforeAll(async () => {
  // Pierwszy bookable pracownik na potrzeby testów public.
  const u1 = await prisma.user.upsert({
    where: { email: 'pub-employee-1@tatanga.eu' },
    update: { bookable: true, active: true },
    create: {
      email: 'pub-employee-1@tatanga.eu',
      passwordHash: 'x',
      firstName: 'Pub',
      lastName: 'Pierwsza',
      role: 'EMPLOYEE',
      active: true,
      bookable: true,
      color: '#aabbcc',
      bio: 'Specjalistka od strzyżeń.',
    },
  });
  bookableEmployeeId = u1.id;

  const u2 = await prisma.user.upsert({
    where: { email: 'pub-employee-2@tatanga.eu' },
    update: { bookable: true, active: true },
    create: {
      email: 'pub-employee-2@tatanga.eu',
      passwordHash: 'x',
      firstName: 'Pub',
      lastName: 'Druga',
      role: 'EMPLOYEE',
      active: true,
      bookable: true,
    },
  });
  secondEmployeeId = u2.id;

  const u3 = await prisma.user.upsert({
    where: { email: 'pub-reception@tatanga.eu' },
    update: { bookable: false, active: true },
    create: {
      email: 'pub-reception@tatanga.eu',
      passwordHash: 'x',
      firstName: 'Pub',
      lastName: 'Recepcja',
      role: 'RECEPTION',
      active: true,
      bookable: false,
    },
  });
  unbookableUserId = u3.id;

  // Usługi.
  const sA = await prisma.service.upsert({
    where: { id: 91001 },
    update: { active: true },
    create: {
      id: 91001,
      name: 'Pub-Strzyżenie',
      durationMinutes: 30,
      price: '60.00',
      category: 'Fryzjer',
      active: true,
    },
  });
  serviceAId = sA.id;

  const sB = await prisma.service.upsert({
    where: { id: 91002 },
    update: { active: true },
    create: {
      id: 91002,
      name: 'Pub-Farbowanie',
      durationMinutes: 60,
      price: '200.00',
      category: 'Fryzjer',
      active: true,
    },
  });
  serviceBId = sB.id;

  const sC = await prisma.service.upsert({
    where: { id: 91003 },
    update: { active: true },
    create: {
      id: 91003,
      name: 'Pub-Manicure',
      durationMinutes: 45,
      price: '120.00',
      category: 'Kosmetyka',
      active: true,
    },
  });
  serviceCId = sC.id;

  const sInactive = await prisma.service.upsert({
    where: { id: 91004 },
    update: { active: false },
    create: {
      id: 91004,
      name: 'Pub-Nieaktywna',
      durationMinutes: 30,
      price: '20.00',
      active: false,
    },
  });
  serviceInactiveId = sInactive.id;

  // Specjalizacje:
  // - employee1 robi A i B,
  // - employee2 robi A i C.
  for (const [uid, sid] of [
    [bookableEmployeeId, serviceAId],
    [bookableEmployeeId, serviceBId],
    [secondEmployeeId, serviceAId],
    [secondEmployeeId, serviceCId],
  ] as const) {
    await prisma.employeeService.upsert({
      where: { userId_serviceId: { userId: uid, serviceId: sid } },
      update: {},
      create: { userId: uid, serviceId: sid },
    });
  }

  // Grafik czwartkowy 09:00–17:00 dla obu bookable pracowników.
  for (const uid of [bookableEmployeeId, secondEmployeeId]) {
    await prisma.schedule.deleteMany({ where: { userId: uid, weekday: 4 } });
    await prisma.schedule.create({
      data: { userId: uid, weekday: 4, startTime: '09:00', endTime: '17:00' },
    });
  }

  // Czyszczenie fixture'owych klientów ze starych przebiegów (telefony unikatowe).
  await prisma.client.deleteMany({
    where: { phone: { in: ['+48700100100', '+48700200200', '+48700300300'] } },
  });
});

describe('public — katalog usług i pracowników', () => {
  it('GET /public/services zwraca tylko aktywne, bez auth', async () => {
    const res = await request(app).get('/api/public/services');
    expect(res.status).toBe(200);
    const ids = res.body.map((s: { id: number }) => s.id) as number[];
    expect(ids).toContain(serviceAId);
    expect(ids).toContain(serviceBId);
    expect(ids).not.toContain(serviceInactiveId);
    const a = res.body.find((s: { id: number }) => s.id === serviceAId);
    expect(a.price).toBe('60.00');
    expect(a.durationMinutes).toBe(30);
  });

  it('GET /public/employees zwraca bookable bez `email`', async () => {
    const res = await request(app).get('/api/public/employees');
    expect(res.status).toBe(200);
    const ids = res.body.map((u: { id: number }) => u.id) as number[];
    expect(ids).toContain(bookableEmployeeId);
    expect(ids).toContain(secondEmployeeId);
    expect(ids).not.toContain(unbookableUserId);
    const e = res.body.find((u: { id: number }) => u.id === bookableEmployeeId);
    expect(e.email).toBeUndefined();
    expect(e.bio).toBe('Specjalistka od strzyżeń.');
  });

  it('GET /public/employees?serviceIds=A,B zwraca tylko employee1', async () => {
    const res = await request(app).get(
      `/api/public/employees?serviceIds=${serviceAId},${serviceBId}`,
    );
    expect(res.status).toBe(200);
    const ids = res.body.map((u: { id: number }) => u.id) as number[];
    expect(ids).toContain(bookableEmployeeId);
    expect(ids).not.toContain(secondEmployeeId);
  });

  it('GET /public/employees?serviceIds=A zwraca obu', async () => {
    const res = await request(app).get(`/api/public/employees?serviceIds=${serviceAId}`);
    expect(res.status).toBe(200);
    const ids = res.body.map((u: { id: number }) => u.id) as number[];
    expect(ids).toContain(bookableEmployeeId);
    expect(ids).toContain(secondEmployeeId);
  });
});

describe('public — availability', () => {
  const thuISO = nextThursdayISO();

  it('400 gdy brak serviceIds', async () => {
    const res = await request(app).get(`/api/public/availability?date=${thuISO}`);
    expect(res.status).toBe(400);
  });

  it('400 gdy data w przeszłości', async () => {
    const past = '2020-01-01';
    const res = await request(app).get(
      `/api/public/availability?serviceIds=${serviceAId}&date=${past}`,
    );
    expect(res.status).toBe(400);
  });

  it('400 gdy pracownik nie wykonuje usługi', async () => {
    const res = await request(app).get(
      `/api/public/availability?serviceIds=${serviceCId}&employeeId=${bookableEmployeeId}&date=${thuISO}`,
    );
    expect(res.status).toBe(400);
  });

  it('404 gdy pracownik nieaktywny / nie-bookable', async () => {
    const res = await request(app).get(
      `/api/public/availability?serviceIds=${serviceAId}&employeeId=${unbookableUserId}&date=${thuISO}`,
    );
    expect(res.status).toBe(404);
  });

  it('happy path z konkretnym pracownikiem zwraca sloty co 15 min', async () => {
    const res = await request(app).get(
      `/api/public/availability?serviceIds=${serviceAId}&employeeId=${bookableEmployeeId}&date=${thuISO}`,
    );
    expect(res.status).toBe(200);
    expect(res.body.date).toBe(thuISO);
    expect(Array.isArray(res.body.slots)).toBe(true);
    expect(res.body.slots.length).toBeGreaterThan(0);
    // Sloty zaczynają się od 09:00 (lokalne) i są co 15 min.
    const first = new Date(res.body.slots[0].startAt);
    expect(first.getHours()).toBe(9);
    expect(first.getMinutes()).toBe(0);
    // Wszystkie z `employeeId` ustawionym.
    for (const s of res.body.slots) {
      expect(s.employeeId).toBe(bookableEmployeeId);
    }
  });

  it('happy path "dowolny pracownik" — sloty deduplikowane po startAt', async () => {
    const res = await request(app).get(
      `/api/public/availability?serviceIds=${serviceAId}&date=${thuISO}`,
    );
    expect(res.status).toBe(200);
    const starts = res.body.slots.map((s: { startAt: string }) => s.startAt) as string[];
    expect(new Set(starts).size).toBe(starts.length); // unikalne
  });
});

describe('public — booking', () => {
  const thuISO = nextThursdayISO();
  let cancelToken = '';
  let appointmentId = 0;

  it('POST bez zgód RODO → 400', async () => {
    const res = await request(app)
      .post('/api/public/bookings')
      .send({
        serviceIds: [serviceAId],
        employeeId: bookableEmployeeId,
        startAt: `${thuISO}T11:00:00+02:00`,
        client: {
          firstName: 'Anna',
          phone: '+48700100100',
          rodoConsent: false,
          smsConsent: true,
        },
      });
    expect(res.status).toBe(400);
  });

  it('POST z błędnym telefonem → 400', async () => {
    const res = await request(app)
      .post('/api/public/bookings')
      .send({
        serviceIds: [serviceAId],
        employeeId: bookableEmployeeId,
        startAt: `${thuISO}T11:00:00+02:00`,
        client: {
          firstName: 'Anna',
          phone: '12',
          rodoConsent: true,
          smsConsent: true,
        },
      });
    expect(res.status).toBe(400);
  });

  it('happy path tworzy klienta i wizytę PUBLIC z cancelToken', async () => {
    const res = await request(app)
      .post('/api/public/bookings')
      .send({
        serviceIds: [serviceAId, serviceBId],
        employeeId: bookableEmployeeId,
        startAt: `${thuISO}T11:00:00+02:00`,
        client: {
          firstName: 'Anna',
          lastName: 'Nowak',
          phone: '+48700100100',
          email: 'anna@example.com',
          rodoConsent: true,
          smsConsent: true,
          marketingConsent: true,
        },
      });
    expect(res.status).toBe(201);
    expect(res.body.cancelToken).toBeDefined();
    expect(res.body.cancelToken.length).toBeGreaterThan(20);
    expect(res.body.totalPrice).toBe('260.00');
    expect(res.body.totalDuration).toBe(90);
    expect(res.body.services).toHaveLength(2);
    cancelToken = res.body.cancelToken;
    appointmentId = res.body.appointmentId;

    // Weryfikacja w bazie: source=PUBLIC, klient utworzony i ma rodoConsent=true.
    const apt = await prisma.appointment.findUnique({ where: { id: appointmentId } });
    expect(apt?.source).toBe('PUBLIC');
    expect(apt?.status).toBe('BOOKED');
    const client = await prisma.client.findUnique({ where: { phone: '+48700100100' } });
    expect(client?.rodoConsent).toBe(true);
    expect(client?.marketingConsent).toBe(true);
    expect(client?.email).toBe('anna@example.com');
  });

  it('konflikt slotu → 409', async () => {
    const res = await request(app)
      .post('/api/public/bookings')
      .send({
        serviceIds: [serviceAId],
        employeeId: bookableEmployeeId,
        startAt: `${thuISO}T11:30:00+02:00`, // koliduje z 11:00–12:30
        client: {
          firstName: 'Beata',
          phone: '+48700200200',
          rodoConsent: true,
          smsConsent: true,
        },
      });
    expect(res.status).toBe(409);
  });

  it('reuse istniejącego klienta po telefonie (aktualizacja imienia)', async () => {
    const res = await request(app)
      .post('/api/public/bookings')
      .send({
        serviceIds: [serviceAId],
        employeeId: secondEmployeeId,
        startAt: `${thuISO}T13:00:00+02:00`,
        client: {
          firstName: 'Anna-Zmieniona',
          phone: '+48700100100', // ten sam co wyżej
          rodoConsent: true,
          smsConsent: true,
        },
      });
    expect(res.status).toBe(201);
    const client = await prisma.client.findUnique({ where: { phone: '+48700100100' } });
    expect(client?.firstName).toBe('Anna-Zmieniona');
    // Liczba klientów z tym telefonem wciąż 1.
    const count = await prisma.client.count({ where: { phone: '+48700100100' } });
    expect(count).toBe(1);
  });

  it('GET /public/bookings/:token zwraca podgląd wizyty', async () => {
    const res = await request(app).get(`/api/public/bookings/${cancelToken}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(appointmentId);
    expect(res.body.client.phone).toBe('+48700100100');
    expect(res.body.services).toHaveLength(2);
    // Regression guard: serviceId (katalog) musi być odrębne od id (line item)
    // — frontend reschedule używa serviceId do zapytania o sloty.
    for (const s of res.body.services as Array<{ id: number; serviceId: number }>) {
      expect(typeof s.serviceId).toBe('number');
      expect(s.serviceId).toBeGreaterThan(0);
    }
    const returnedServiceIds = (res.body.services as Array<{ serviceId: number }>).map(
      (s) => s.serviceId,
    );
    expect(returnedServiceIds.sort()).toEqual([serviceAId, serviceBId].sort());
  });

  it('reschedule flow: serviceId z podglądu działa w /availability (regresja)', async () => {
    // Klient po rezerwacji wchodzi na link "Przełóż". Frontend pobiera podgląd,
    // bierze serviceId z services[] i woła /availability. Wcześniej używał `id`
    // (= AppointmentService.id), przez co BE zwracał 400 "Wybrana usługa nie istnieje".
    const detail = await request(app).get(`/api/public/bookings/${cancelToken}`);
    expect(detail.status).toBe(200);
    const serviceIds = (detail.body.services as Array<{ serviceId: number }>)
      .map((s) => s.serviceId)
      .join(',');
    const employeeId = detail.body.employee.id as number;

    const avail = await request(app).get(
      `/api/public/availability?serviceIds=${serviceIds}&employeeId=${employeeId}&date=${thuISO}`,
    );
    expect(avail.status).toBe(200);
    expect(Array.isArray(avail.body.slots)).toBe(true);
  });

  it('GET /public/bookings/:bad-token → 404', async () => {
    const res = await request(app).get('/api/public/bookings/nieistniejacy-token-xyz');
    expect(res.status).toBe(404);
  });

  it('reschedule na inny wolny slot — 200, ten sam token', async () => {
    const res = await request(app)
      .post(`/api/public/bookings/${cancelToken}/reschedule`)
      .send({ startAt: `${thuISO}T15:00:00+02:00` });
    expect(res.status).toBe(200);
    expect(res.body.cancelToken).toBe(cancelToken);
    const apt = await prisma.appointment.findUnique({ where: { id: appointmentId } });
    expect(apt?.startAt.toISOString()).toBe(new Date(`${thuISO}T15:00:00+02:00`).toISOString());
  });

  it('cancel anuluje i unieważnia token', async () => {
    const res = await request(app).post(`/api/public/bookings/${cancelToken}/cancel`);
    expect(res.status).toBe(200);

    const apt = await prisma.appointment.findUnique({ where: { id: appointmentId } });
    expect(apt?.status).toBe('CANCELLED');
    expect(apt?.cancelToken).toBeNull();

    // Ten sam token już nie działa.
    const after = await request(app).get(`/api/public/bookings/${cancelToken}`);
    expect(after.status).toBe(404);
  });

  it('cancel ponownie po unieważnieniu → 404', async () => {
    const res = await request(app).post(`/api/public/bookings/${cancelToken}/cancel`);
    expect(res.status).toBe(404);
  });
});
