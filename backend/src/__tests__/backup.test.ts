/**
 * Faza 17 — testy backupu SQLite.
 *
 * Pokrycie:
 *   - pure helper `chooseFilesToDelete`: 14 dziennych, 4 sobotnie, 3 miesięczne,
 *     starsze pliki idą do usunięcia,
 *   - `runBackup`: tworzy plik docelowy o nazwie YYYY-MM-DD w env.BACKUP_DIR
 *     (atomic VACUUM INTO), sprawdzamy nagłówek SQLite,
 *   - `rotateBackups`: usuwa pliki spoza retention.
 *
 * Granice testowane bardzo świadomie — to jedyne pure-helpery które dotykają
 * dat. Pomyłka w retention = utrata starych archiwów albo zapchany dysk.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  chooseFilesToDelete,
  formatDate,
  rotateBackups,
  runBackup,
} from '../infra/backup/service.js';

describe('Faza 17 — backup: chooseFilesToDelete (pure)', () => {
  it('zachowuje 14 dziennych wstecz włącznie z dzisiaj', () => {
    const today = new Date(2026, 4, 15); // 2026-05-15 (czwartek)
    const dates: string[] = [];
    for (let i = 0; i < 30; i++) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      dates.push(formatDate(d));
    }
    const toDelete = chooseFilesToDelete(dates, today);

    // Dni 0..13 — zachowane (14 sztuk).
    for (let i = 0; i <= 13; i++) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      expect(toDelete).not.toContain(formatDate(d));
    }

    // Dzień 14 wstecz: 2026-05-01 — to PIERWSZY DZIEŃ MIESIĄCA, retencja miesięczna chroni.
    // Sprawdźmy że jest zachowany.
    expect(toDelete).not.toContain('2026-05-01');
  });

  it('zachowuje 4 ostatnie soboty (poza 14-dniowym oknem)', () => {
    // 2026-05-15 to czwartek. Sobota tego tygodnia: 2026-05-09 (TAK, sobota jest WCZEŚNIEJ — sobota poprzedniej soboty).
    // Cofamy w sobotę: czwartek → cofamy 5 dni (czw=4 → sob=6, więc cofamy do POPRZEDNIEJ soboty czyli sob 2026-05-09).
    // Soboty wstecz: 2026-05-09 (w 14-dniowym oknie), 2026-05-02 (w oknie), 2026-04-25, 2026-04-18.
    const today = new Date(2026, 4, 15);
    const dates: string[] = [];
    for (let i = 0; i < 90; i++) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      dates.push(formatDate(d));
    }
    const toDelete = chooseFilesToDelete(dates, today);

    // Soboty: 2026-04-25, 2026-04-18 — zachowane.
    expect(toDelete).not.toContain('2026-04-25');
    expect(toDelete).not.toContain('2026-04-18');

    // 2026-04-11 to sobota sprzed 5 cykli — NIE zachowana przez weekly.
    // (chyba że to pierwszy miesiąca lub w oknie 14-dniowym; nie jest)
    expect(toDelete).toContain('2026-04-11');
  });

  it('zachowuje pierwsze dni 3 ostatnich miesięcy', () => {
    const today = new Date(2026, 4, 15);
    const dates: string[] = [];
    for (let i = 0; i < 120; i++) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      dates.push(formatDate(d));
    }
    const toDelete = chooseFilesToDelete(dates, today);

    expect(toDelete).not.toContain('2026-05-01');
    expect(toDelete).not.toContain('2026-04-01');
    expect(toDelete).not.toContain('2026-03-01');

    // 1 lutego sprzed kwartału — NIE zachowany.
    expect(toDelete).toContain('2026-02-01');
  });

  it('usuwa pliki dawne (sprzed wszystkich retention)', () => {
    const today = new Date(2026, 4, 15);
    const dates = ['2025-12-15', '2025-11-30', '2024-01-01'];
    const toDelete = chooseFilesToDelete(dates, today);
    expect(toDelete).toEqual(expect.arrayContaining(dates));
  });

  it('pusta lista wejściowa → pusta lista do usunięcia', () => {
    expect(chooseFilesToDelete([], new Date())).toEqual([]);
  });
});

describe('Faza 17 — backup: runBackup + rotateBackups (integracja z Prismą)', () => {
  const tempDir = path.join(os.tmpdir(), `crm-backup-test-${Date.now()}`);
  let originalBackupDir = '';

  beforeAll(async () => {
    // Przekierowujemy BACKUP_DIR na tempa — env został już sparsowany przy
    // imporcie, więc nadpisujemy bezpośrednio. Możemy to zrobić, bo to runtime
    // czyta wartość przez referencję `env.BACKUP_DIR`.
    const { env } = await import('../config/env.js');
    originalBackupDir = env.BACKUP_DIR;
    (env as { BACKUP_DIR: string }).BACKUP_DIR = tempDir;
    await fs.mkdir(tempDir, { recursive: true });
  });

  afterAll(async () => {
    const { env } = await import('../config/env.js');
    (env as { BACKUP_DIR: string }).BACKUP_DIR = originalBackupDir;
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('runBackup tworzy plik o właściwej nazwie i zawiera nagłówek SQLite', async () => {
    const now = new Date(2026, 4, 15, 3, 0, 0);
    const result = await runBackup(now);

    expect(result.file).toContain('db-2026-05-15.sqlite');
    expect(result.bytes).toBeGreaterThan(0);

    // SQLite ma magiczny nagłówek "SQLite format 3\0" (16 bajtów).
    const handle = await fs.open(result.file, 'r');
    const buf = Buffer.alloc(16);
    await handle.read(buf, 0, 16, 0);
    await handle.close();
    expect(buf.toString('utf8', 0, 15)).toBe('SQLite format 3');
  });

  it('rotateBackups usuwa pliki spoza retention', async () => {
    // Podrzucamy 5 sztucznych plików z bardzo starych dat.
    const stale = ['2024-01-01', '2024-02-01', '2024-03-15', '2024-06-30', '2024-12-31'];
    for (const d of stale) {
      await fs.writeFile(path.join(tempDir, `db-${d}.sqlite`), Buffer.from([0]));
    }

    const result = await rotateBackups(new Date(2026, 4, 15));
    expect(result.deleted.sort()).toEqual(stale.sort());

    for (const d of stale) {
      const exists = await fs
        .stat(path.join(tempDir, `db-${d}.sqlite`))
        .then(() => true)
        .catch(() => false);
      expect(exists).toBe(false);
    }
  });

  it('rotateBackups ignoruje pliki o nieznanych nazwach', async () => {
    const foreign = ['readme.txt', 'note.log', 'db-broken.sqlite', 'random'];
    for (const f of foreign) {
      await fs.writeFile(path.join(tempDir, f), Buffer.from([0]));
    }
    const result = await rotateBackups(new Date(2026, 4, 15));
    expect(result.deleted).not.toEqual(expect.arrayContaining(foreign));

    // Pliki wciąż istnieją.
    for (const f of foreign) {
      const exists = await fs
        .stat(path.join(tempDir, f))
        .then(() => true)
        .catch(() => false);
      expect(exists).toBe(true);
    }
  });
});
