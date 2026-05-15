/**
 * Faza 17 — backup SQLite.
 *
 * Strategia: cron codzienny robi `VACUUM INTO 'path/db-YYYY-MM-DD.sqlite'`
 * (atomic backup natywny SQLite >= 3.27 — kopia spójna nawet podczas
 * zapisów). Plik ląduje w `env.BACKUP_DIR`, który w dockerze siedzi
 * na tym samym wolumenie co baza (`/data`), więc snapshot VPS-a łapie
 * razem `database.sqlite` i historię kopii.
 *
 * Rotacja (zgodnie z sekcją 10 CLAUDE.md):
 *   - ostatnie 14 dni (codzienne),
 *   - + ostatnie 4 soboty (poza 14-dniowym oknem — tygodniówki),
 *   - + pierwszy każdego z ostatnich 3 miesięcy (miesięczne archiwum).
 *
 * Funkcja `chooseFilesToDelete` jest czysta — testowana jednostkowo
 * (`backend/src/__tests__/backup.test.ts`). Egzekucja `runBackup` /
 * `rotateBackups` używa prismy i fs — wymaga środowiska runtime.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env.js';
import { prisma } from '../prisma.js';
import { logger } from '../logger.js';

/** Format daty `YYYY-MM-DD` w lokalnej strefie procesu (Europe/Warsaw). */
export function formatDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Czysta funkcja decyzyjna: na podstawie listy dat istniejących backupów
 * i „dziś" zwraca listę dat do usunięcia. Trzyma:
 *   - 14 dziennych (today, today-1, …, today-13),
 *   - 4 ostatnie soboty (sobota włącznie),
 *   - pierwsze dni 3 ostatnich miesięcy (1 bieżącego, 1 poprzedniego, 1 sprzed dwóch).
 *
 * Pliki spoza tych zestawów → delete.
 */
export function chooseFilesToDelete(existingDates: string[], today: Date): string[] {
  const keep = new Set<string>();

  // 14 dziennych (włącznie z dzisiaj).
  for (let i = 0; i < 14; i++) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    keep.add(formatDate(d));
  }

  // Ostatnie 4 soboty. Cofamy do najbliższej soboty (włącznie),
  // potem co 7 dni wstecz.
  const sat = new Date(today);
  const dow = sat.getDay(); // 0=niedz, 6=sob
  const daysToSat = (dow + 1) % 7; // niedz→1, pon→2, …, sob→0
  sat.setDate(sat.getDate() - daysToSat);
  for (let i = 0; i < 4; i++) {
    const d = new Date(sat);
    d.setDate(d.getDate() - i * 7);
    keep.add(formatDate(d));
  }

  // Pierwsze dni 3 ostatnich miesięcy.
  for (let i = 0; i < 3; i++) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    keep.add(formatDate(d));
  }

  return existingDates.filter((dateStr) => !keep.has(dateStr));
}

const FILENAME_PATTERN = /^db-(\d{4}-\d{2}-\d{2})\.sqlite$/;

/** Wykonuje atomic backup bazy przez `VACUUM INTO`. */
export async function runBackup(now: Date = new Date()): Promise<{ file: string; bytes: number }> {
  await fs.mkdir(env.BACKUP_DIR, { recursive: true });
  const dateStr = formatDate(now);
  const backupPath = path.join(env.BACKUP_DIR, `db-${dateStr}.sqlite`);

  // SQLite VACUUM INTO 'path' — atomic snapshot. Escapujemy apostrofy zgodnie
  // ze składnią SQL string literal (potrojona apostrofa). Ścieżka pochodzi
  // z env + nazwy YYYY-MM-DD, więc realnie apostrofu być nie powinno, ale
  // lepiej dmuchać na zimne (chroni przed katalogiem z apostrofem w nazwie).
  const safe = backupPath.replace(/'/g, "''");
  await prisma.$executeRawUnsafe(`VACUUM INTO '${safe}'`);

  const { size } = await fs.stat(backupPath);
  return { file: backupPath, bytes: size };
}

/** Skanuje katalog, usuwa pliki spoza retention policy. */
export async function rotateBackups(now: Date = new Date()): Promise<{ deleted: string[] }> {
  let files: string[];
  try {
    files = await fs.readdir(env.BACKUP_DIR);
  } catch {
    return { deleted: [] };
  }

  const dates: string[] = [];
  for (const f of files) {
    const m = f.match(FILENAME_PATTERN);
    if (m) dates.push(m[1]);
  }

  const toDelete = chooseFilesToDelete(dates, now);
  const deleted: string[] = [];
  for (const dateStr of toDelete) {
    const filePath = path.join(env.BACKUP_DIR, `db-${dateStr}.sqlite`);
    try {
      await fs.unlink(filePath);
      deleted.push(dateStr);
    } catch (err) {
      logger.warn({ err, file: filePath }, '[backup] failed to delete old backup');
    }
  }
  return { deleted };
}

/** Pełen pipeline: backup + rotacja. Loguje wynik, nie rzuca. */
export async function runBackupAndRotate(now: Date = new Date()): Promise<void> {
  try {
    const created = await runBackup(now);
    logger.info({ file: created.file, bytes: created.bytes }, '[backup] created');
  } catch (err) {
    logger.error({ err }, '[backup] failed to create backup');
    return;
  }
  try {
    const rot = await rotateBackups(now);
    if (rot.deleted.length > 0) {
      logger.info({ deleted: rot.deleted }, '[backup] rotated old files');
    }
  } catch (err) {
    logger.warn({ err }, '[backup] rotation failed (continuing)');
  }
}
