/* eslint-disable no-console */
/**
 * Seed galerii portfolio pracowników (Faza 16).
 *
 * Strategia (decyzja użytkownika 2026-05-14): zamiast pobierać zdjęcia
 * z internetu — generujemy placeholdery SVG przez sharpa. Każde zdjęcie
 * to gradient w kolorze pracownika + tekst nazwy usługi. Deterministyczne,
 * idempotentne, offline. Wystarczające do demonstracji UI (siatka, lightbox,
 * filtr po usłudze, RBAC own-vs-admin).
 *
 * Idempotencja: jeśli pracownik ma już zdjęcia w bazie, pomijamy go.
 * Uruchamiane na końcu głównego seedu (prisma/seed.ts) — po użytkownikach,
 * usługach i specjalizacjach.
 */

import path from 'node:path';
import { promises as fs } from 'node:fs';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { PrismaClient } from '@prisma/client';

const UPLOADS_DIR = process.env.UPLOADS_DIR ?? '/data/uploads';
const GALLERY_DIR = path.join(UPLOADS_DIR, 'gallery');
const PUBLIC_URL_PREFIX = '/api/gallery/files';

const MAX_PER_USER = 4;
const FULL_WIDTH = 1600;
const FULL_HEIGHT = 1200;
const THUMB = 400;

/**
 * Drugi kolor dla gradientu — komplement koloru pracownika. Mapowanie
 * sztywne, bo zachowuje stylistykę „beauty salon": ciepłe, pastelowe tony.
 */
const COMPLEMENT_BY_HEX: Record<string, string> = {
  '#f59e0b': '#fde68a', // bursztyn (Tomasz) → kremowy
  '#ef4444': '#fecaca', // czerwień (Paulina) → pudrowy
  '#ec4899': '#fbcfe8', // róż (Katarzyna) → pudrowy róż
  '#a855f7': '#e9d5ff', // fiolet (Magdalena) → lawenda
  '#6366f1': '#c7d2fe',
  '#06b6d4': '#a5f3fc',
  '#14b8a6': '#99f6e4',
};

function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '&':
        return '&amp;';
      case '\'':
        return '&apos;';
      case '"':
        return '&quot;';
      default:
        return c;
    }
  });
}

function buildSvg(opts: {
  width: number;
  height: number;
  primary: string;
  secondary: string;
  serviceName: string;
  employeeName: string;
  monogram: string;
}): string {
  const { width, height, primary, secondary, serviceName, employeeName, monogram } = opts;
  // Czcionki systemowe (sharp renderuje przez librsvg + fontconfig); zostawiamy
  // generic stack, żeby działało na Linux/Windows/Mac kontenerach.
  const safeService = escapeXml(serviceName);
  const safeEmployee = escapeXml(employeeName);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${primary}"/>
      <stop offset="100%" stop-color="${secondary}"/>
    </linearGradient>
    <radialGradient id="vignette" cx="50%" cy="50%" r="65%">
      <stop offset="60%" stop-color="rgba(0,0,0,0)"/>
      <stop offset="100%" stop-color="rgba(0,0,0,0.25)"/>
    </radialGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#bg)"/>
  <circle cx="${width / 2}" cy="${height / 2 - 60}" r="${Math.min(width, height) * 0.18}" fill="rgba(255,255,255,0.35)"/>
  <text x="${width / 2}" y="${height / 2 - 30}" font-family="Georgia, 'Times New Roman', serif" font-size="${Math.min(width, height) * 0.18}" font-weight="700" text-anchor="middle" fill="${primary}">${escapeXml(monogram)}</text>
  <text x="${width / 2}" y="${height / 2 + 140}" font-family="'Segoe UI', Arial, sans-serif" font-size="${Math.min(width, height) * 0.055}" font-weight="600" text-anchor="middle" fill="rgba(255,255,255,0.95)">${safeService}</text>
  <text x="${width / 2}" y="${height / 2 + 220}" font-family="'Segoe UI', Arial, sans-serif" font-size="${Math.min(width, height) * 0.035}" font-weight="400" text-anchor="middle" fill="rgba(255,255,255,0.85)">${safeEmployee}</text>
  <rect width="${width}" height="${height}" fill="url(#vignette)"/>
</svg>`;
}

function monogramOf(firstName: string, lastName: string): string {
  return `${firstName.charAt(0)}${lastName.charAt(0)}`.toUpperCase();
}

async function renderImagePair(svg: string): Promise<{ id: string; imageUrl: string; thumbnailUrl: string }> {
  const id = crypto.randomUUID();
  const fullPath = path.join(GALLERY_DIR, `${id}.webp`);
  const thumbPath = path.join(GALLERY_DIR, `${id}.thumb.webp`);
  const buffer = Buffer.from(svg, 'utf-8');

  await sharp(buffer)
    .resize({ width: FULL_WIDTH, height: FULL_HEIGHT, fit: 'cover' })
    .webp({ quality: 85 })
    .toFile(fullPath);

  await sharp(buffer)
    .resize({ width: THUMB, height: THUMB, fit: 'cover', position: 'center' })
    .webp({ quality: 80 })
    .toFile(thumbPath);

  return {
    id,
    imageUrl: `${PUBLIC_URL_PREFIX}/${id}.webp`,
    thumbnailUrl: `${PUBLIC_URL_PREFIX}/${id}.thumb.webp`,
  };
}

export async function seedGalleryForBookableEmployees(prisma: PrismaClient): Promise<void> {
  await fs.mkdir(GALLERY_DIR, { recursive: true });

  const bookable = await prisma.user.findMany({
    where: { bookable: true, active: true },
    include: {
      services: {
        include: { service: { select: { id: true, name: true } } },
      },
      galleryItems: { select: { id: true } },
    },
    orderBy: { id: 'asc' },
  });

  let createdTotal = 0;

  for (const user of bookable) {
    if (user.galleryItems.length > 0) {
      console.log(
        `     ↳ ${user.firstName} ${user.lastName}: ma już ${user.galleryItems.length} zdjęć — pomijam.`,
      );
      continue;
    }
    if (user.services.length === 0) {
      console.log(`     ↳ ${user.firstName} ${user.lastName}: brak specjalizacji — pomijam.`);
      continue;
    }

    const primary = (user.color ?? '#94a3b8').toLowerCase();
    const secondary = COMPLEMENT_BY_HEX[primary] ?? '#f1f5f9';
    const monogram = monogramOf(user.firstName, user.lastName);
    const employeeFullName = `${user.firstName} ${user.lastName}`;

    // Bierzemy do MAX_PER_USER usług — pierwsze w kolejności ID.
    const picked = user.services.slice(0, MAX_PER_USER);

    for (let i = 0; i < picked.length; i++) {
      const svc = picked[i]!.service;
      const svg = buildSvg({
        width: FULL_WIDTH,
        height: FULL_HEIGHT,
        primary,
        secondary,
        serviceName: svc.name,
        employeeName: employeeFullName,
        monogram,
      });
      const { imageUrl, thumbnailUrl } = await renderImagePair(svg);

      await prisma.galleryItem.create({
        data: {
          userId: user.id,
          imageUrl,
          thumbnailUrl,
          caption: `${svc.name} — portfolio`,
          serviceId: svc.id,
          order: i,
        },
      });
      createdTotal++;
    }

    console.log(`     ↳ ${user.firstName} ${user.lastName}: dodano ${picked.length} zdjęć.`);
  }

  console.log(`     OK: ${createdTotal} zdjęć w galerii.`);
}
