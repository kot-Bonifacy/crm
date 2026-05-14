/**
 * Testy Fazy 16 — galeria portfolio pracowników.
 *
 * Pokrywa:
 *   - POST /api/gallery (multipart) — happy path, walidacja MIME, walidacja
 *     rozmiaru (5 MB), limit 20/usera, RBAC (admin / własny EMPLOYEE / cudzy
 *     EMPLOYEE → 403 / RECEPTION → 403 / anon → 401), wymaganie bookable=true.
 *   - GET /api/gallery — z filtrem userId/serviceId, sortowanie po `order`.
 *   - PATCH /api/gallery/:id — autor + admin; cudzy EMPLOYEE → 403; walidacja
 *     serviceId musi być w specjalizacjach właściciela.
 *   - DELETE /api/gallery/:id — autor + admin; pliki webp znikają z dysku.
 *   - GET /api/public/gallery — bez auth, filtr po serviceIds (z fallbackiem
 *     na zdjęcia bez tagu), nie pokazuje galerii pracowników nieaktywnych
 *     albo bookable=false.
 *   - Endpoint static /api/gallery/files/:filename — sprawdzenie, że plik
 *     istnieje i HTTP 200; path traversal blokowany.
 *
 * Pliki: do uploadu tworzymy minimalne JPG-i (3×3 px, kolor jednorodny)
 * przez sharpa wprost w teście — żeby nie zależeć od plików w repo.
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import bcrypt from 'bcrypt';
import request from 'supertest';
import sharp from 'sharp';
import { GALLERY_LIMIT_PER_USER } from '@crm/shared';
import { createApp } from '../app.js';
import { prisma } from '../infra/prisma.js';

const app = createApp();
const adminEmail = 'admin-test@tatanga.eu';
const receptionEmail = 'reception-test@tatanga.eu';
const employeeEmail = 'employee-test@tatanga.eu';
const password = 'TestPass2026';
const galleryOwnerEmail = 'gallery-owner-test@tatanga.eu';
const galleryOtherEmail = 'gallery-other-test@tatanga.eu';
const galleryNotBookableEmail = 'gallery-notbookable-test@tatanga.eu';

let adminToken = '';
let receptionToken = '';
let employeeToken = '';
let ownerToken = '';
let ownerId = 0;
let otherId = 0;
let notBookableId = 0;

let svcXId = 0;
let svcYId = 0;
let svcZId = 0; // owner nie wykonuje tej usługi

async function login(email: string): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return res.body.accessToken as string;
}

async function buildJpeg(opts: { width?: number; height?: number; r?: number; g?: number; b?: number } = {}): Promise<Buffer> {
  const w = opts.width ?? 800;
  const h = opts.height ?? 600;
  return sharp({
    create: {
      width: w,
      height: h,
      channels: 3,
      background: { r: opts.r ?? 100, g: opts.g ?? 150, b: opts.b ?? 200 },
    },
  })
    .jpeg({ quality: 80 })
    .toBuffer();
}

beforeAll(async () => {
  adminToken = await login(adminEmail);
  receptionToken = await login(receptionEmail);
  employeeToken = await login(employeeEmail);

  const passwordHash = await bcrypt.hash(password, 12);

  const owner = await prisma.user.upsert({
    where: { email: galleryOwnerEmail },
    update: { bookable: true, active: true, role: 'EMPLOYEE' },
    create: {
      email: galleryOwnerEmail,
      passwordHash,
      firstName: 'Gallery',
      lastName: 'Owner',
      role: 'EMPLOYEE',
      bookable: true,
      active: true,
      color: '#ec4899',
    },
  });
  ownerId = owner.id;
  ownerToken = await login(galleryOwnerEmail);

  const other = await prisma.user.upsert({
    where: { email: galleryOtherEmail },
    update: { bookable: true, active: true, role: 'EMPLOYEE' },
    create: {
      email: galleryOtherEmail,
      passwordHash,
      firstName: 'Gallery',
      lastName: 'Other',
      role: 'EMPLOYEE',
      bookable: true,
      active: true,
    },
  });
  otherId = other.id;

  const notBookable = await prisma.user.upsert({
    where: { email: galleryNotBookableEmail },
    update: { bookable: false, active: true, role: 'EMPLOYEE' },
    create: {
      email: galleryNotBookableEmail,
      passwordHash,
      firstName: 'NotBookable',
      lastName: 'Emp',
      role: 'EMPLOYEE',
      bookable: false,
      active: true,
    },
  });
  notBookableId = notBookable.id;

  const svcX = await prisma.service.upsert({
    where: { id: 9800 },
    update: {},
    create: {
      id: 9800,
      name: 'Gallery Service X',
      durationMinutes: 30,
      price: '100.00',
      category: 'Fryzjer',
      active: true,
    },
  });
  svcXId = svcX.id;
  const svcY = await prisma.service.upsert({
    where: { id: 9801 },
    update: {},
    create: {
      id: 9801,
      name: 'Gallery Service Y',
      durationMinutes: 30,
      price: '100.00',
      category: 'Kosmetyka',
      active: true,
    },
  });
  svcYId = svcY.id;
  const svcZ = await prisma.service.upsert({
    where: { id: 9802 },
    update: {},
    create: {
      id: 9802,
      name: 'Gallery Service Z',
      durationMinutes: 30,
      price: '100.00',
      category: 'Kosmetyka',
      active: true,
    },
  });
  svcZId = svcZ.id;

  // Owner ma X i Y. Other ma X. NIKT nie ma Z.
  await prisma.employeeService.deleteMany({ where: { userId: { in: [ownerId, otherId] } } });
  await prisma.employeeService.createMany({
    data: [
      { userId: ownerId, serviceId: svcXId },
      { userId: ownerId, serviceId: svcYId },
      { userId: otherId, serviceId: svcXId },
    ],
  });

  // Czyścimy galerie z poprzednich rund (na wypadek upsert bazy).
  await prisma.galleryItem.deleteMany({
    where: { userId: { in: [ownerId, otherId, notBookableId] } },
  });
});

describe('Faza 16 — POST /api/gallery (upload)', () => {
  it('happy path: właściciel uploaduje JPG z caption + serviceId', async () => {
    const buf = await buildJpeg({ r: 200, g: 100, b: 100 });
    const res = await request(app)
      .post('/api/gallery')
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('caption', 'Pierwsza praca')
      .field('serviceId', String(svcXId))
      .attach('image', buf, 'test.jpg');

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      userId: ownerId,
      caption: 'Pierwsza praca',
      serviceId: svcXId,
      order: 0,
    });
    expect(res.body.imageUrl).toMatch(/^\/api\/gallery\/files\/[a-z0-9-]+\.webp$/);
    expect(res.body.thumbnailUrl).toMatch(/^\/api\/gallery\/files\/[a-z0-9-]+\.thumb\.webp$/);
    expect(res.body.service?.name).toBe('Gallery Service X');

    // Plik istnieje na dysku.
    const filename = res.body.imageUrl.split('/').pop()!;
    const fullPath = path.resolve(process.cwd(), 'tmp', 'test-uploads', 'gallery', filename);
    const stat = await fs.stat(fullPath);
    expect(stat.isFile()).toBe(true);
    expect(stat.size).toBeGreaterThan(0);
  });

  it('happy path: admin może dodać zdjęcie cudzemu pracownikowi', async () => {
    const buf = await buildJpeg();
    const res = await request(app)
      .post('/api/gallery')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('userId', String(ownerId))
      .field('caption', 'Wgrane przez admina')
      .attach('image', buf, 'test.jpg');
    expect(res.status).toBe(201);
    expect(res.body.userId).toBe(ownerId);
    expect(res.body.order).toBeGreaterThan(0); // następny po pierwszym
  });

  it('order jest auto-inkrementowany dla kolejnego zdjęcia', async () => {
    const buf = await buildJpeg();
    const res = await request(app)
      .post('/api/gallery')
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('image', buf, 'test.jpg');
    expect(res.status).toBe(201);
    // Trzecie zdjęcie ownera = order 2.
    expect(res.body.order).toBe(2);
  });

  it('walidacja MIME: PDF odrzucony 400', async () => {
    const res = await request(app)
      .post('/api/gallery')
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('image', Buffer.from('%PDF-1.4 fake'), { filename: 'doc.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });

  it('walidacja rozmiaru: plik > 5 MB odrzucony 400', async () => {
    // Tworzymy duży JPEG (6 MB+) — większy rozmiar przez większą rozdzielczość.
    // Wystarczy bardzo duży obraz wymagający tylu bajtów po jpeg encode.
    const big = await sharp({
      create: { width: 5000, height: 5000, channels: 3, background: { r: 255, g: 0, b: 0 } },
    })
      .jpeg({ quality: 100 })
      .toBuffer();
    // Jeśli z jakiegoś powodu wyszedł mniejszy niż 5 MB, dosypujemy padding —
    // multer i tak parsuje całe body i sprawdza limit przed sharpem.
    const padded = big.length < 5 * 1024 * 1024
      ? Buffer.concat([big, Buffer.alloc(5 * 1024 * 1024 + 1024 - big.length)])
      : big;

    const res = await request(app)
      .post('/api/gallery')
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('image', padded, 'big.jpg');
    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain('Plik za duży');
  });

  it('brak pliku: 400', async () => {
    const res = await request(app)
      .post('/api/gallery')
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('caption', 'no file');
    expect(res.status).toBe(400);
  });

  it('serviceId spoza specjalizacji: 400', async () => {
    const buf = await buildJpeg();
    const res = await request(app)
      .post('/api/gallery')
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('serviceId', String(svcZId))
      .attach('image', buf, 'test.jpg');
    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain('specjalizacjach');
  });

  it('cudzy EMPLOYEE nie może wgrać do galerii innego pracownika: 403', async () => {
    const buf = await buildJpeg();
    const res = await request(app)
      .post('/api/gallery')
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('userId', String(otherId))
      .attach('image', buf, 'test.jpg');
    expect(res.status).toBe(403);
  });

  it('RECEPTION → 403', async () => {
    const buf = await buildJpeg();
    const res = await request(app)
      .post('/api/gallery')
      .set('Authorization', `Bearer ${receptionToken}`)
      .field('userId', String(ownerId))
      .attach('image', buf, 'test.jpg');
    expect(res.status).toBe(403);
  });

  it('anonimowy klient → 401', async () => {
    const buf = await buildJpeg();
    const res = await request(app).post('/api/gallery').attach('image', buf, 'test.jpg');
    expect(res.status).toBe(401);
  });

  it('nie można uploadować do pracownika nie-bookable: 400', async () => {
    const buf = await buildJpeg();
    const res = await request(app)
      .post('/api/gallery')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('userId', String(notBookableId))
      .attach('image', buf, 'test.jpg');
    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain('bookable');
  });

  it('limit 20 zdjęć: 21. zwraca 409', async () => {
    // Dotychczas owner ma 3 zdjęcia (1 happy + 1 admin + 1 order=2). Dolewamy
    // do 20 i sprawdzamy że 21. już 409.
    const current = await prisma.galleryItem.count({ where: { userId: ownerId } });
    expect(current).toBeLessThanOrEqual(GALLERY_LIMIT_PER_USER);
    const remaining = GALLERY_LIMIT_PER_USER - current;
    for (let i = 0; i < remaining; i++) {
      const buf = await buildJpeg({ width: 200, height: 200 });
      const res = await request(app)
        .post('/api/gallery')
        .set('Authorization', `Bearer ${ownerToken}`)
        .attach('image', buf, 'fill.jpg');
      expect(res.status).toBe(201);
    }
    // 21.
    const buf = await buildJpeg({ width: 200, height: 200 });
    const res = await request(app)
      .post('/api/gallery')
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('image', buf, 'one-too-many.jpg');
    expect(res.status).toBe(409);
    expect(res.body.error.message).toContain('limit');
  });
});

describe('Faza 16 — GET /api/gallery', () => {
  it('zwraca listę z filtrem userId', async () => {
    const res = await request(app)
      .get('/api/gallery')
      .query({ userId: ownerId })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBe(GALLERY_LIMIT_PER_USER);
    expect(res.body.every((it: { userId: number }) => it.userId === ownerId)).toBe(true);
    // posortowane po order ASC
    const orders = res.body.map((it: { order: number }) => it.order);
    for (let i = 1; i < orders.length; i++) {
      expect(orders[i]).toBeGreaterThanOrEqual(orders[i - 1]);
    }
  });

  it('filtr po serviceId', async () => {
    const res = await request(app)
      .get('/api/gallery')
      .query({ userId: ownerId, serviceId: svcXId })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body.every((it: { serviceId: number | null }) => it.serviceId === svcXId)).toBe(true);
  });

  it('każdy zalogowany może odpytać (matryca RBAC pozwala podglądać)', async () => {
    const res = await request(app)
      .get('/api/gallery')
      .set('Authorization', `Bearer ${receptionToken}`);
    expect(res.status).toBe(200);
  });
});

describe('Faza 16 — PATCH /api/gallery/:id', () => {
  it('autor może zmienić caption i order', async () => {
    const first = await prisma.galleryItem.findFirst({
      where: { userId: ownerId },
      orderBy: { id: 'asc' },
    });
    expect(first).toBeTruthy();
    const res = await request(app)
      .patch(`/api/gallery/${first!.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ caption: 'Zmienione', order: 5 });
    expect(res.status).toBe(200);
    expect(res.body.caption).toBe('Zmienione');
    expect(res.body.order).toBe(5);
  });

  it('cudzy EMPLOYEE → 403', async () => {
    const first = await prisma.galleryItem.findFirst({ where: { userId: ownerId } });
    const res = await request(app)
      .patch(`/api/gallery/${first!.id}`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ caption: 'Hacked' });
    expect(res.status).toBe(403);
  });

  it('admin może edytować dowolne', async () => {
    const first = await prisma.galleryItem.findFirst({ where: { userId: ownerId } });
    const res = await request(app)
      .patch(`/api/gallery/${first!.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ caption: 'Admin edit' });
    expect(res.status).toBe(200);
    expect(res.body.caption).toBe('Admin edit');
  });

  it('walidacja serviceId — usługa nie w specjalizacjach właściciela', async () => {
    const first = await prisma.galleryItem.findFirst({ where: { userId: ownerId } });
    const res = await request(app)
      .patch(`/api/gallery/${first!.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ serviceId: svcZId });
    expect(res.status).toBe(400);
  });

  it('można wyczyścić serviceId przez null', async () => {
    const first = await prisma.galleryItem.findFirst({
      where: { userId: ownerId, serviceId: { not: null } },
    });
    if (!first) return;
    const res = await request(app)
      .patch(`/api/gallery/${first.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ serviceId: null });
    expect(res.status).toBe(200);
    expect(res.body.serviceId).toBeNull();
  });
});

describe('Faza 16 — DELETE /api/gallery/:id', () => {
  it('autor może skasować — plik znika z dysku', async () => {
    const buf = await buildJpeg();
    // Najpierw uplodujemy nowe zdjęcie (limit owner-a wbity, ale po DELETE wróci)
    // Zamiast — bierzemy istniejące pierwsze i kasujemy.
    const item = await prisma.galleryItem.findFirst({
      where: { userId: ownerId },
      orderBy: { id: 'desc' },
    });
    expect(item).toBeTruthy();
    const filename = item!.imageUrl.split('/').pop()!;
    const fullPath = path.resolve(process.cwd(), 'tmp', 'test-uploads', 'gallery', filename);
    await fs.stat(fullPath); // istnieje przed kasowaniem
    void buf;

    const res = await request(app)
      .delete(`/api/gallery/${item!.id}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(res.status).toBe(204);

    const dbAfter = await prisma.galleryItem.findUnique({ where: { id: item!.id } });
    expect(dbAfter).toBeNull();

    // Plik z dysku — best-effort, ale powinien zniknąć.
    await expect(fs.stat(fullPath)).rejects.toThrow();
  });

  it('cudzy EMPLOYEE → 403', async () => {
    const item = await prisma.galleryItem.findFirst({ where: { userId: ownerId } });
    const res = await request(app)
      .delete(`/api/gallery/${item!.id}`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(res.status).toBe(403);
  });

  it('admin może skasować cudze', async () => {
    const item = await prisma.galleryItem.findFirst({ where: { userId: ownerId } });
    const res = await request(app)
      .delete(`/api/gallery/${item!.id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(204);
  });
});

describe('Faza 16 — GET /api/public/gallery (bez auth)', () => {
  beforeAll(async () => {
    // Po teście limitu i delete-ach mamy mniej niż 20. Dodajemy świeżą paczkę
    // do otherId żeby istniały także zdjęcia z svcY, oraz "ogólne" (bez tagu).
    await prisma.galleryItem.deleteMany({ where: { userId: otherId } });
    const buf = await buildJpeg();
    // Other ma tylko svcX w specjalizacjach.
    await request(app)
      .post('/api/gallery')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('userId', String(otherId))
      .field('serviceId', String(svcXId))
      .attach('image', buf, 'a.jpg');
    await request(app)
      .post('/api/gallery')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('userId', String(otherId))
      .attach('image', buf, 'general.jpg'); // bez serviceId
  });

  it('wymaga userId', async () => {
    const res = await request(app).get('/api/public/gallery');
    expect(res.status).toBe(400);
  });

  it('zwraca pustą listę dla pracownika nie-bookable', async () => {
    const res = await request(app).get('/api/public/gallery').query({ userId: notBookableId });
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('zwraca zdjęcia bookable bez tokenu', async () => {
    const res = await request(app).get('/api/public/gallery').query({ userId: otherId });
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);
  });

  it('filtr serviceIds: zwraca zdjęcia z tagiem + ogólne (bez tagu)', async () => {
    const res = await request(app)
      .get('/api/public/gallery')
      .query({ userId: otherId, serviceIds: String(svcYId) });
    expect(res.status).toBe(200);
    // svcY nie ma żadnych zdjęć w other, ale jest "ogólne" bez tagu →
    // powinno wrócić to ogólne (bo OR { serviceId IN [svcY] OR serviceId = null }).
    expect(res.body.some((it: { serviceId: number | null }) => it.serviceId === null)).toBe(true);
    expect(res.body.some((it: { serviceId: number | null }) => it.serviceId === svcXId)).toBe(false);
  });
});

describe('Faza 16 — GET /api/gallery/files/:filename (static)', () => {
  it('serwuje istniejący plik webp (200)', async () => {
    const buf = await buildJpeg();
    // Owner po DELETE-ach ma <20, ale jeden z pierwszych testów może mieć orphan. Dodajemy nowe.
    await prisma.galleryItem.deleteMany({ where: { userId: ownerId } });
    const create = await request(app)
      .post('/api/gallery')
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('image', buf, 't.jpg');
    expect(create.status).toBe(201);

    const url = create.body.imageUrl as string;
    const res = await request(app).get(url);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/webp/);
  });

  it('blokuje path traversal: 400', async () => {
    const res = await request(app).get('/api/gallery/files/..%2Fetc%2Fpasswd');
    // Express dekoduje URL, więc do handlera trafia "../etc/passwd"
    expect([400, 404]).toContain(res.status);
  });

  it('nieistniejący plik: 404', async () => {
    const res = await request(app).get('/api/gallery/files/nonexistent-uuid.webp');
    expect(res.status).toBe(404);
  });
});
