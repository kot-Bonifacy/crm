/* eslint-disable no-console */
/**
 * Drugi krok czyszczenia: usuwa 3 nadliczbowe specjalizacje seed-userów,
 * które dorzuciły testy automatyczne (kiedy zamiast test.db pisały do dev.db).
 *
 * Seed (zgodnie z backend/prisma/seed.ts):
 *   - Paulina (id 5): tylko [1=Strzyżenie damskie, 2=Strzyżenie męskie, 5=Modelowanie]
 *   - Magdalena (id 7): tylko [6=Manicure hybrydowy, 8=Oczyszczanie twarzy, 9=Henna, 10=Depilacja]
 *
 * Galeria bez tagu (id 16,17,18,19) — ZACHOWANA na życzenie użytkownika.
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log('🧹 Krok 2: przywrócenie specjalizacji do stanu seed');

  const result = await prisma.$transaction(async (tx) => {
    // Paulina id=5: usuń serviceId IN (3=Koloryzacja, 4=Refleksy)
    const paulina = await tx.employeeService.deleteMany({
      where: { userId: 5, serviceId: { in: [3, 4] } },
    });
    // Magdalena id=7: usuń serviceId=7 (Pedicure)
    const magdalena = await tx.employeeService.deleteMany({
      where: { userId: 7, serviceId: 7 },
    });
    return { paulina: paulina.count, magdalena: magdalena.count };
  });

  console.log('   - Paulina (usunięto Koloryzację/Refleksy):', result.paulina);
  console.log('   - Magdalena (usunięto Pedicure):', result.magdalena);

  const finalEmpServices = await prisma.employeeService.count();
  console.log('\n📊 employeeServices po cleanupie:', finalEmpServices, '(oczekiwane 17)');

  if (finalEmpServices !== 17) {
    console.warn('⚠ Niezgodność z seedem! Sprawdź ręcznie.');
  } else {
    console.log('✅ Zgodne z seedem.');
  }
}

main()
  .catch((e) => {
    console.error('❌ Błąd:', e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
