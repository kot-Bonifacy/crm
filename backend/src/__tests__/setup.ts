/**
 * Setup dla vitest: świeża baza SQLite (test.db), wykonanie migracji,
 * utworzenie fixture'a usera. Pojedynczy worker (singleFork w configu)
 * pozwala wszystkim testom dzielić ten sam stan.
 */

import { execSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll } from 'vitest';
import bcrypt from 'bcrypt';

const dbFile = resolve(process.cwd(), 'prisma', 'test.db');

beforeAll(async () => {
  // Czysta baza za każdym uruchomieniem suite'a.
  try {
    rmSync(dbFile, { force: true });
    rmSync(`${dbFile}-journal`, { force: true });
  } catch {
    // ignore
  }

  execSync('npx prisma migrate deploy', {
    stdio: 'inherit',
    env: { ...process.env },
  });

  // Lazy import po migracji, żeby Prisma Client wskoczył na świeży plik.
  const { prisma } = await import('../infra/prisma.js');

  await prisma.user.create({
    data: {
      email: 'admin-test@tatanga.eu',
      passwordHash: await bcrypt.hash('TestPass2026', 12),
      firstName: 'Admin',
      lastName: 'Test',
      role: 'ADMIN',
      active: true,
    },
  });

  await prisma.user.create({
    data: {
      email: 'employee-test@tatanga.eu',
      passwordHash: await bcrypt.hash('TestPass2026', 12),
      firstName: 'Pracownik',
      lastName: 'Test',
      role: 'EMPLOYEE',
      active: true,
    },
  });
});

afterAll(async () => {
  const { prisma } = await import('../infra/prisma.js');
  await prisma.$disconnect();
});
