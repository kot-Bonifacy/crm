/**
 * Backfill kolumny `Client.searchKey` dla rekordów istniejących sprzed
 * migracji `add_client_search_key`. Idempotentny — można uruchamiać
 * wielokrotnie bez efektów ubocznych (zawsze przelicza od zera).
 *
 * Uruchomienie:
 *   npm --workspace backend run backfill:client-search-key
 */

import { PrismaClient } from '@prisma/client';
import { buildClientSearchKey } from '../src/utils/searchKey.js';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const clients = await prisma.client.findMany({
    select: { id: true, firstName: true, lastName: true, email: true, anonymizedAt: true },
  });

  let updated = 0;
  for (const c of clients) {
    const key = c.anonymizedAt
      ? 'anonim'
      : buildClientSearchKey({
          firstName: c.firstName,
          lastName: c.lastName,
          email: c.email,
        });
    await prisma.client.update({ where: { id: c.id }, data: { searchKey: key } });
    updated++;
  }

  console.log(`Backfill OK — zaktualizowano ${updated} klientów.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => {
    void prisma.$disconnect();
  });
