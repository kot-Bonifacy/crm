/**
 * Global setup vitesta — uruchamiany jednokrotnie przed całym runem,
 * niezależnie od liczby plików testowych. Czyści `test.db`, aplikuje
 * migracje i seeduje fixture'y (admin + employee). To pozwala uniknąć
 * "database is locked" gdy wiele plików równolegle wywołuje
 * `prisma migrate deploy`.
 */

import { execSync } from 'node:child_process';
import { rmSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import bcrypt from 'bcrypt';

const dbFile = resolve(process.cwd(), 'prisma', 'test.db');
const uploadsDir = resolve(process.cwd(), 'tmp', 'test-uploads');

// Twardo wymuszamy izolowaną bazę testową. BEZ tego Prisma czyta DATABASE_URL
// z `.env` (file:./dev.db) i testy piszą do dev-bazy — dokładnie ten bug
// zaśmiecił dev.db 2026-05-16. Override musi nastąpić PRZED `prisma migrate deploy`
// oraz PRZED jakimkolwiek importem `../infra/prisma.js`.
process.env.DATABASE_URL = `file:${dbFile}`;

export default async function setup(): Promise<void> {
  try {
    rmSync(dbFile, { force: true });
    rmSync(`${dbFile}-journal`, { force: true });
  } catch {
    // ignore
  }

  // Faza 16 — czysty katalog uploadów dla każdej rundy testów.
  try {
    rmSync(uploadsDir, { force: true, recursive: true });
  } catch {
    // ignore
  }
  mkdirSync(uploadsDir, { recursive: true });

  execSync('npx prisma migrate deploy', {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
  });

  const { prisma } = await import('../infra/prisma.js');

  const passwordHash = await bcrypt.hash('TestPass2026', 12);

  await prisma.user.upsert({
    where: { email: 'admin-test@tatanga.eu' },
    update: {},
    create: {
      email: 'admin-test@tatanga.eu',
      passwordHash,
      firstName: 'Admin',
      lastName: 'Test',
      role: 'ADMIN',
      active: true,
    },
  });

  await prisma.user.upsert({
    where: { email: 'employee-test@tatanga.eu' },
    update: {},
    create: {
      email: 'employee-test@tatanga.eu',
      passwordHash,
      firstName: 'Pracownik',
      lastName: 'Test',
      role: 'EMPLOYEE',
      bookable: true,
      active: true,
    },
  });

  await prisma.user.upsert({
    where: { email: 'reception-test@tatanga.eu' },
    update: {},
    create: {
      email: 'reception-test@tatanga.eu',
      passwordHash,
      firstName: 'Recepcja',
      lastName: 'Test',
      role: 'RECEPTION',
      active: true,
    },
  });

  await prisma.$disconnect();
}
