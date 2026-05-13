/**
 * Testy Fazy 15 — karty lojalnościowe (system tierowy).
 *
 * Pokrywa:
 *   - czysty helper `computeLoyaltyDiscount` (granice progów, manual override),
 *   - GET /api/loyalty/cards/:clientId — RBAC, auto-create, payload,
 *   - PATCH /api/loyalty/cards/:clientId/manual-discount — RBAC + walidacja,
 *   - snapshot zniżki przy tworzeniu wizyty (staff): pozycje
 *     dostają originalPrice + price po zniżce, totalPrice ze zniżką,
 *   - increment visitsCount / totalSpent przy oznaczeniu wizyty jako COMPLETED,
 *   - idempotencja: drugi POST /complete → 409, brak podwójnego incrementu,
 *   - anonimizacja klienta zachowuje LoyaltyCard (decyzja Fazy 15).
 *
 * Trick fixturowy: zamiast tworzyć 10 wizyt żeby wbić klienta na tier 1,
 * w `beforeAll` ustawiamy `loyaltyCard.visitsCount` bezpośrednio (admin
 * symulujący stan po wielu wizytach). Test sprawdza, że NASTĘPNA wizyta
 * (utworzona przez API) dostaje snapshot zniżki.
 */

import { beforeAll, describe, expect, it } from 'vitest';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { computeLoyaltyDiscount, type LoyaltyTierConfig } from '@crm/shared';
import { createApp } from '../app.js';
import { prisma } from '../infra/prisma.js';

const app = createApp();
const adminEmail = 'admin-test@tatanga.eu';
const receptionEmail = 'reception-test@tatanga.eu';
const employeeEmail = 'employee-test@tatanga.eu';
const password = 'TestPass2026';
const loyaltyEmpEmail = 'loyalty-emp-test@tatanga.eu';

let adminToken = '';
let receptionToken = '';
let employeeToken = '';
let employeeId = 0;
let loyaltyEmpId = 0;
let svcAId = 0;
let svcBId = 0;
let clientFreshId = 0; // 0 wizyt — brak zniżki
let clientRegularId = 0; // 10 wizyt → tier 1
let clientVipId = 0; // 20 wizyt → tier 2
let clientManualId = 0; // 0 wizyt + manual 20% override
let clientAnonId = 0; // do testu anonimizacji

async function login(email: string): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return res.body.accessToken as string;
}

function nextWednesdayISO(): string {
  const d = new Date();
  d.setDate(d.getDate() + ((10 - d.getDay()) % 7) + 7);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

beforeAll(async () => {
  adminToken = await login(adminEmail);
  receptionToken = await login(receptionEmail);

  const me = await request(app)
    .get('/api/auth/me')
    .set('Authorization', `Bearer ${adminToken}`);
  expect(me.status).toBe(200);

  const passwordHash = await bcrypt.hash(password, 12);
  // Osobny pracownik dla F15, żeby wizyty nie kolidowały z testami F7/F14.
  const emp = await prisma.user.upsert({
    where: { email: loyaltyEmpEmail },
    update: { bookable: true, active: true, role: 'EMPLOYEE' },
    create: {
      email: loyaltyEmpEmail,
      passwordHash,
      firstName: 'Loyalty',
      lastName: 'Emp',
      role: 'EMPLOYEE',
      bookable: true,
      active: true,
    },
  });
  loyaltyEmpId = emp.id;
  employeeToken = await login(loyaltyEmpEmail);

  // EMPLOYEE id do RBAC negative testów (różny od loyaltyEmpId — sprawdzamy
  // że "jakiś" pracownik dostaje 403 na GET karty)
  const otherMe = await request(app)
    .get('/api/auth/me')
    .set('Authorization', `Bearer ${await login(employeeEmail)}`);
  employeeId = otherMe.body.user.id as number;

  const svcA = await prisma.service.upsert({
    where: { id: 9700 },
    update: {},
    create: {
      id: 9700,
      name: 'Loyalty Service A',
      durationMinutes: 30,
      price: '100.00',
      category: 'Fryzjer',
      active: true,
    },
  });
  svcAId = svcA.id;

  const svcB = await prisma.service.upsert({
    where: { id: 9701 },
    update: {},
    create: {
      id: 9701,
      name: 'Loyalty Service B',
      durationMinutes: 30,
      price: '49.99',
      category: 'Fryzjer',
      active: true,
    },
  });
  svcBId = svcB.id;

  // Specjalizacje i grafik (środa 09:00–17:00).
  await prisma.employeeService.upsert({
    where: { userId_serviceId: { userId: loyaltyEmpId, serviceId: svcAId } },
    update: {},
    create: { userId: loyaltyEmpId, serviceId: svcAId },
  });
  await prisma.employeeService.upsert({
    where: { userId_serviceId: { userId: loyaltyEmpId, serviceId: svcBId } },
    update: {},
    create: { userId: loyaltyEmpId, serviceId: svcBId },
  });
  await prisma.schedule.deleteMany({ where: { userId: loyaltyEmpId } });
  await prisma.schedule.create({
    data: { userId: loyaltyEmpId, weekday: 3, startTime: '09:00', endTime: '17:00' },
  });

  // Klienci F15 mają unikalny prefix +48702... (różny od innych testów),
  // więc upsert nie koliduje z fixture'ami innych test-suite'ów uruchamianymi
  // równolegle. Karty lojalnościowe ustawiamy osobno (upsert nie obsługuje
  // nested create dla relacji 1:1 idempotentnie).
  async function upsertLoyaltyClient(
    phone: string,
    firstName: string,
    lastName: string,
    card: { visitsCount?: number; totalSpent?: string; manualDiscountPercent?: number },
  ): Promise<number> {
    const c = await prisma.client.upsert({
      where: { phone },
      update: { firstName, lastName, anonymizedAt: null },
      create: {
        firstName,
        lastName,
        phone,
        rodoConsent: true,
        rodoConsentAt: new Date(),
        searchKey: `${firstName.toLowerCase()} ${lastName.toLowerCase()}`,
      },
    });
    await prisma.loyaltyCard.upsert({
      where: { clientId: c.id },
      update: {
        visitsCount: card.visitsCount ?? 0,
        totalSpent: card.totalSpent ?? '0',
        manualDiscountPercent: card.manualDiscountPercent ?? 0,
      },
      create: {
        clientId: c.id,
        visitsCount: card.visitsCount ?? 0,
        totalSpent: card.totalSpent ?? '0',
        manualDiscountPercent: card.manualDiscountPercent ?? 0,
      },
    });
    // Kasujemy ewentualne stare wizyty z poprzednich runów tego testu (kart
    // nie kasujemy — chcemy żeby visitsCount był deterministyczny).
    await prisma.appointment.deleteMany({ where: { clientId: c.id } });
    return c.id;
  }

  clientFreshId = await upsertLoyaltyClient('+48702000001', 'Loy', 'Fresh', {});
  clientRegularId = await upsertLoyaltyClient('+48702000002', 'Loy', 'Regular', {
    visitsCount: 10,
    totalSpent: '1000.00',
  });
  clientVipId = await upsertLoyaltyClient('+48702000003', 'Loy', 'VIP', {
    visitsCount: 20,
    totalSpent: '2000.00',
  });
  clientManualId = await upsertLoyaltyClient('+48702000004', 'Loy', 'Manual', {
    manualDiscountPercent: 20,
  });
  clientAnonId = await upsertLoyaltyClient('+48702000005', 'Loy', 'ToAnon', {
    visitsCount: 5,
    totalSpent: '300.00',
  });
});

// =====================================================================
// computeLoyaltyDiscount — pure helper
// =====================================================================

describe('computeLoyaltyDiscount', () => {
  const cfg: LoyaltyTierConfig = {
    tier1: { visits: 10, percent: 10 },
    tier2: { visits: 20, percent: 20 },
  };

  it('0 wizyt → tier 0, 0%', () => {
    const r = computeLoyaltyDiscount(0, 0, cfg);
    expect(r.automaticTier).toBe(0);
    expect(r.automaticPercent).toBe(0);
    expect(r.effectivePercent).toBe(0);
  });

  it('9 wizyt → tier 0 (poniżej progu)', () => {
    const r = computeLoyaltyDiscount(9, 0, cfg);
    expect(r.automaticTier).toBe(0);
    expect(r.effectivePercent).toBe(0);
  });

  it('10 wizyt → tier 1, 10%', () => {
    const r = computeLoyaltyDiscount(10, 0, cfg);
    expect(r.automaticTier).toBe(1);
    expect(r.automaticPercent).toBe(10);
    expect(r.effectivePercent).toBe(10);
  });

  it('19 wizyt → tier 1', () => {
    const r = computeLoyaltyDiscount(19, 0, cfg);
    expect(r.automaticTier).toBe(1);
    expect(r.effectivePercent).toBe(10);
  });

  it('20 wizyt → tier 2, 20%', () => {
    const r = computeLoyaltyDiscount(20, 0, cfg);
    expect(r.automaticTier).toBe(2);
    expect(r.effectivePercent).toBe(20);
  });

  it('25 wizyt → tier 2', () => {
    const r = computeLoyaltyDiscount(25, 0, cfg);
    expect(r.automaticTier).toBe(2);
    expect(r.effectivePercent).toBe(20);
  });

  it('manual 15% + 5 wizyt → effective 15% (manual wygrywa)', () => {
    const r = computeLoyaltyDiscount(5, 15, cfg);
    expect(r.automaticTier).toBe(0);
    expect(r.automaticPercent).toBe(0);
    expect(r.manualPercent).toBe(15);
    expect(r.effectivePercent).toBe(15);
  });

  it('manual 5% + 20 wizyt → effective 20% (auto wygrywa)', () => {
    const r = computeLoyaltyDiscount(20, 5, cfg);
    expect(r.automaticTier).toBe(2);
    expect(r.automaticPercent).toBe(20);
    expect(r.manualPercent).toBe(5);
    expect(r.effectivePercent).toBe(20);
  });

  it('ujemne / nieuczciwe wartości są clampowane', () => {
    const r = computeLoyaltyDiscount(-3, -5, cfg);
    expect(r.automaticTier).toBe(0);
    expect(r.manualPercent).toBe(0);
    expect(r.effectivePercent).toBe(0);
  });

  it('manual 200% jest clampowany do 100', () => {
    const r = computeLoyaltyDiscount(0, 200, cfg);
    expect(r.manualPercent).toBe(100);
    expect(r.effectivePercent).toBe(100);
  });
});

// =====================================================================
// GET /api/loyalty/cards/:clientId — RBAC + payload + auto-create
// =====================================================================

describe('GET /api/loyalty/cards/:clientId', () => {
  it('admin: 200 dla świeżego klienta (auto-create karty)', async () => {
    const res = await request(app)
      .get(`/api/loyalty/cards/${clientFreshId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.clientId).toBe(clientFreshId);
    expect(res.body.visitsCount).toBe(0);
    expect(res.body.totalSpent).toBe('0.00');
    expect(res.body.automaticTier).toBe(0);
    expect(res.body.effectivePercent).toBe(0);
    expect(res.body.nextTier).toEqual({ tier: 1, visitsRemaining: 10, percent: 10 });
    expect(res.body.config.tier1).toEqual({ visits: 10, percent: 10 });
    expect(res.body.config.tier2).toEqual({ visits: 20, percent: 20 });
  });

  it('admin: tier 1 dla klienta z 10 wizytami', async () => {
    const res = await request(app)
      .get(`/api/loyalty/cards/${clientRegularId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.automaticTier).toBe(1);
    expect(res.body.automaticPercent).toBe(10);
    expect(res.body.effectivePercent).toBe(10);
    expect(res.body.nextTier).toEqual({ tier: 2, visitsRemaining: 10, percent: 20 });
  });

  it('admin: tier 2 dla klienta z 20 wizytami — nextTier=null', async () => {
    const res = await request(app)
      .get(`/api/loyalty/cards/${clientVipId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.automaticTier).toBe(2);
    expect(res.body.effectivePercent).toBe(20);
    expect(res.body.nextTier).toBeNull();
  });

  it('admin: manual override podnosi effective bez zmiany automaticTier', async () => {
    const res = await request(app)
      .get(`/api/loyalty/cards/${clientManualId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.automaticTier).toBe(0);
    expect(res.body.automaticPercent).toBe(0);
    expect(res.body.manualDiscountPercent).toBe(20);
    expect(res.body.effectivePercent).toBe(20);
  });

  it('reception: 200 (operacyjny dostęp do karty)', async () => {
    const res = await request(app)
      .get(`/api/loyalty/cards/${clientFreshId}`)
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(200);
  });

  it('employee: 403 (brak dostępu do modułu)', async () => {
    const res = await request(app)
      .get(`/api/loyalty/cards/${clientFreshId}`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(403);
  });

  it('anon: 401', async () => {
    const res = await request(app).get(`/api/loyalty/cards/${clientFreshId}`);
    expect(res.status).toBe(401);
  });

  it('nieistniejący klient: 404', async () => {
    const res = await request(app)
      .get('/api/loyalty/cards/999999')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
  });
});

// =====================================================================
// PATCH manual-discount
// =====================================================================

describe('PATCH /api/loyalty/cards/:clientId/manual-discount', () => {
  it('admin ustawia 15%', async () => {
    const res = await request(app)
      .patch(`/api/loyalty/cards/${clientFreshId}/manual-discount`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ manualDiscountPercent: 15 });
    expect(res.status).toBe(200);
    expect(res.body.manualDiscountPercent).toBe(15);
    expect(res.body.effectivePercent).toBe(15);
  });

  it('admin resetuje do 0 (klient wraca na automatyczny tier)', async () => {
    const res = await request(app)
      .patch(`/api/loyalty/cards/${clientFreshId}/manual-discount`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ manualDiscountPercent: 0 });
    expect(res.status).toBe(200);
    expect(res.body.manualDiscountPercent).toBe(0);
    expect(res.body.effectivePercent).toBe(0);
  });

  it('reception: 403', async () => {
    const res = await request(app)
      .patch(`/api/loyalty/cards/${clientFreshId}/manual-discount`)
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({ manualDiscountPercent: 10 });
    expect(res.status).toBe(403);
  });

  it('employee: 403', async () => {
    const res = await request(app)
      .patch(`/api/loyalty/cards/${clientFreshId}/manual-discount`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ manualDiscountPercent: 10 });
    expect(res.status).toBe(403);
  });

  it('walidacja: -5 → 400', async () => {
    const res = await request(app)
      .patch(`/api/loyalty/cards/${clientFreshId}/manual-discount`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ manualDiscountPercent: -5 });
    expect(res.status).toBe(400);
  });

  it('walidacja: 101 → 400', async () => {
    const res = await request(app)
      .patch(`/api/loyalty/cards/${clientFreshId}/manual-discount`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ manualDiscountPercent: 101 });
    expect(res.status).toBe(400);
  });

  it('walidacja: 12.5 → 400 (musi być int)', async () => {
    const res = await request(app)
      .patch(`/api/loyalty/cards/${clientFreshId}/manual-discount`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ manualDiscountPercent: 12.5 });
    expect(res.status).toBe(400);
  });

  it('audit log zapisał zmianę', async () => {
    const log = await prisma.auditLog.findFirst({
      where: { action: 'loyalty.manual_discount.update' },
      orderBy: { id: 'desc' },
    });
    expect(log).toBeTruthy();
  });
});

// =====================================================================
// Snapshot zniżki przy tworzeniu wizyty (POST /api/appointments)
// =====================================================================

describe('Appointment create — snapshot zniżki lojalnościowej', () => {
  const wedISO = nextWednesdayISO();

  it('świeży klient (0 wizyt) → wizyta bez zniżki', async () => {
    const res = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        clientId: clientFreshId,
        employeeId: loyaltyEmpId,
        startAt: `${wedISO}T09:00:00+02:00`,
        services: [{ serviceId: svcAId }],
      });
    expect(res.status).toBe(201);
    expect(res.body.discount.percent).toBe(0);
    expect(res.body.discount.loyaltyTier).toBe(0);
    expect(res.body.discount.amount).toBe('0.00');
    expect(res.body.totalPrice).toBe('100.00');
    expect(res.body.services[0].price).toBe('100.00');
    expect(res.body.services[0].originalPrice).toBeNull();
  });

  it('klient tier 1 (10 wizyt) → 10% zniżki na pozycję', async () => {
    const res = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        clientId: clientRegularId,
        employeeId: loyaltyEmpId,
        startAt: `${wedISO}T10:00:00+02:00`,
        services: [{ serviceId: svcAId }],
      });
    expect(res.status).toBe(201);
    expect(res.body.discount.percent).toBe(10);
    expect(res.body.discount.loyaltyTier).toBe(1);
    expect(res.body.services[0].price).toBe('90.00');
    expect(res.body.services[0].originalPrice).toBe('100.00');
    expect(res.body.totalPrice).toBe('90.00');
    expect(res.body.discount.amount).toBe('10.00');
    expect(res.body.discount.originalTotalPrice).toBe('100.00');
  });

  it('klient VIP (20 wizyt) z multi-usługą → 20% zniżki, half-up na pozycji', async () => {
    // svcA=100.00 → 80.00, svcB=49.99 → 39.992 → half-up 39.99
    // Sprawdza zaokrąglanie half-up per pozycja (jak F14 prowizji).
    const res = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        clientId: clientVipId,
        employeeId: loyaltyEmpId,
        startAt: `${wedISO}T11:00:00+02:00`,
        services: [{ serviceId: svcAId }, { serviceId: svcBId }],
      });
    expect(res.status).toBe(201);
    expect(res.body.discount.percent).toBe(20);
    expect(res.body.discount.loyaltyTier).toBe(2);
    const svcLines = res.body.services as Array<{
      serviceId: number;
      price: string;
      originalPrice: string;
    }>;
    const lineA = svcLines.find((s) => s.serviceId === svcAId)!;
    const lineB = svcLines.find((s) => s.serviceId === svcBId)!;
    expect(lineA.price).toBe('80.00');
    expect(lineA.originalPrice).toBe('100.00');
    expect(lineB.price).toBe('39.99');
    expect(lineB.originalPrice).toBe('49.99');
    expect(res.body.totalPrice).toBe('119.99');
    expect(res.body.discount.amount).toBe('30.00');
    expect(res.body.discount.originalTotalPrice).toBe('149.99');
  });

  it('manual override 20% u klienta z 0 wizyt → 20% zniżki na wizycie', async () => {
    const res = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        clientId: clientManualId,
        employeeId: loyaltyEmpId,
        startAt: `${wedISO}T12:00:00+02:00`,
        services: [{ serviceId: svcAId }],
      });
    expect(res.status).toBe(201);
    expect(res.body.discount.percent).toBe(20);
    // loyaltyTier pokazuje stan AUTO — klient ma 0 wizyt, więc tier=0.
    // Manual to override, nie zmienia tieru (decyzja Fazy 15).
    expect(res.body.discount.loyaltyTier).toBe(0);
    expect(res.body.services[0].price).toBe('80.00');
    expect(res.body.totalPrice).toBe('80.00');
  });
});

// =====================================================================
// Increment przy COMPLETED + idempotencja
// =====================================================================

describe('Appointment complete — increment karty', () => {
  const wedISO = nextWednesdayISO();
  let aptId = 0;
  let preVisits = 0;

  it('przed complete: pobiera stan karty', async () => {
    const res = await request(app)
      .get(`/api/loyalty/cards/${clientFreshId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    preVisits = res.body.visitsCount as number;
  });

  it('tworzy nową wizytę u świeżego klienta', async () => {
    const res = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        clientId: clientFreshId,
        employeeId: loyaltyEmpId,
        startAt: `${wedISO}T13:00:00+02:00`,
        services: [{ serviceId: svcAId }],
      });
    expect(res.status).toBe(201);
    aptId = res.body.id as number;
  });

  it('po POST /complete: visitsCount += 1, totalSpent += totalPrice', async () => {
    const complete = await request(app)
      .post(`/api/appointments/${aptId}/complete`)
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(complete.status).toBe(200);
    expect(complete.body.status).toBe('COMPLETED');

    const card = await request(app)
      .get(`/api/loyalty/cards/${clientFreshId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(card.status).toBe(200);
    expect(card.body.visitsCount).toBe(preVisits + 1);
    // Cena 100.00, brak zniżki → totalSpent rośnie o 100.00.
    expect(Number(card.body.totalSpent)).toBeGreaterThanOrEqual(100);
  });

  it('drugi POST /complete → 409 (idempotencja — brak podwójnego incrementu)', async () => {
    const dup = await request(app)
      .post(`/api/appointments/${aptId}/complete`)
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(dup.status).toBe(409);

    const card = await request(app)
      .get(`/api/loyalty/cards/${clientFreshId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(card.body.visitsCount).toBe(preVisits + 1);
  });

  it('COMPLETED wizyta klienta tier-1 wlicza totalSpent po zniżce, nie pełnej', async () => {
    // Stwórz wizytę u clientRegular (10 wizyt → 10% zniżki).
    const create = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        clientId: clientRegularId,
        employeeId: loyaltyEmpId,
        startAt: `${wedISO}T14:00:00+02:00`,
        services: [{ serviceId: svcAId }],
      });
    expect(create.status).toBe(201);
    expect(create.body.totalPrice).toBe('90.00'); // 100 - 10%

    const cardBefore = await request(app)
      .get(`/api/loyalty/cards/${clientRegularId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    const spentBefore = Number(cardBefore.body.totalSpent);
    const visitsBefore = cardBefore.body.visitsCount as number;

    const complete = await request(app)
      .post(`/api/appointments/${create.body.id}/complete`)
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(complete.status).toBe(200);

    const cardAfter = await request(app)
      .get(`/api/loyalty/cards/${clientRegularId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(cardAfter.body.visitsCount).toBe(visitsBefore + 1);
    // Po zniżce klient zapłacił 90.00, nie 100.00.
    expect(Number(cardAfter.body.totalSpent) - spentBefore).toBeCloseTo(90, 2);
  });
});

// =====================================================================
// Anonimizacja klienta zachowuje LoyaltyCard
// =====================================================================

describe('Anonimizacja vs LoyaltyCard', () => {
  it('po anonimizacji karta nadal istnieje z visitsCount=5', async () => {
    // Pobierz stan przed.
    const before = await request(app)
      .get(`/api/loyalty/cards/${clientAnonId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(before.status).toBe(200);
    expect(before.body.visitsCount).toBe(5);

    // Anonimizacja (admin).
    const anon = await request(app)
      .post(`/api/clients/${clientAnonId}/anonymize`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(anon.status).toBe(200);

    // Karta nadal dostępna z poprzednimi statystykami.
    const after = await request(app)
      .get(`/api/loyalty/cards/${clientAnonId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(after.status).toBe(200);
    expect(after.body.visitsCount).toBe(5);
    expect(after.body.totalSpent).toBe('300.00');
  });
});

// =====================================================================
// Smoke check — typecheck dla `employeeId` (zmienne unused-block guard)
// =====================================================================

describe('smoke', () => {
  it('employeeId pobrane prawidłowo', () => {
    expect(employeeId).toBeGreaterThan(0);
  });
});
