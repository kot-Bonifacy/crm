/* eslint-disable no-console */
/**
 * Czyszczenie dev.db po teście automatycznym który (przez bug w globalSetup.ts)
 * zaśmiecił dev-bazę zamiast pisać do test.db.
 *
 * Zachowuje:
 *   - users id 1..7    (seed F1: admin + 2 recepcjonistki + 4 pracowników bookable)
 *   - services id 1..10 (seed F1)
 *   - clients id 1..5  (ręczne wpisy użytkownika z UI: Paweł Gaweł, Paweł, Moro, Hans, Aga)
 *   - schedules / employeeServices / galleryItems powiązane TYLKO z zachowywanymi user-ami/services
 *
 * Usuwa wszystko inne, w tym appointments/notes/loyaltyCards/scheduleExceptions/
 * commissionRules/notifications/auditLogs/refreshTokens/clientMainNotes.
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const SEED_USER_IDS = [1, 2, 3, 4, 5, 6, 7];
const SEED_SERVICE_IDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const KEEP_CLIENT_IDS = [1, 2, 3, 4, 5];

async function main() {
  console.log('🧹 Czyszczenie startuje');
  console.log('   Zachowuję: users', SEED_USER_IDS, 'services', SEED_SERVICE_IDS, 'clients', KEEP_CLIENT_IDS);

  await prisma.$transaction(async (tx) => {
    // 1. Tabele eksploatacyjne — wszystko (były generowane wyłącznie testami)
    const deletedNotifications = await tx.notification.deleteMany({});
    const deletedAuditLogs = await tx.auditLog.deleteMany({});
    const deletedRefreshTokens = await tx.refreshToken.deleteMany({});
    console.log('   - notifications:', deletedNotifications.count);
    console.log('   - auditLogs:', deletedAuditLogs.count);
    console.log('   - refreshTokens:', deletedRefreshTokens.count);

    // 2. Wizyty i powiązane (notes, appointmentServices) — w bazie są tylko 2 testowe.
    //    Najpierw dzieci, potem rodzice.
    const deletedNotes = await tx.note.deleteMany({});
    const deletedAptServices = await tx.appointmentService.deleteMany({});
    const deletedAppointments = await tx.appointment.deleteMany({});
    console.log('   - notes:', deletedNotes.count);
    console.log('   - appointmentServices:', deletedAptServices.count);
    console.log('   - appointments:', deletedAppointments.count);

    // 3. Karty lojalnościowe — żaden zachowywany klient (1-5) nie ma karty,
    //    bo żaden nie miał wizyty COMPLETED. Bezpiecznie czyścimy wszystko.
    const deletedLoyalty = await tx.loyaltyCard.deleteMany({});
    console.log('   - loyaltyCards:', deletedLoyalty.count);

    // 4. Główne notatki klienta — wszystkie były testowe (klienci 1-5 nigdy nie dostali notatki).
    const deletedMainNotes = await tx.clientMainNote.deleteMany({});
    console.log('   - clientMainNotes:', deletedMainNotes.count);

    // 5. Klienci spoza listy zachowywanych
    const deletedClients = await tx.client.deleteMany({
      where: { id: { notIn: KEEP_CLIENT_IDS } },
    });
    console.log('   - clients (poza 1-5):', deletedClients.count);

    // 6. Reguły prowizyjne — wszystkie z testów
    const deletedCommissions = await tx.commissionRule.deleteMany({});
    console.log('   - commissionRules:', deletedCommissions.count);

    // 7. Wyjątki grafiku — wszystkie z testów
    const deletedExceptions = await tx.scheduleException.deleteMany({});
    console.log('   - scheduleExceptions:', deletedExceptions.count);

    // 8. Galeria — usuwamy tylko zdjęcia użytkowników/usług testowych.
    //    Seed F16 wgrywa placeholdery dla bookable seed-userów (id 4-7).
    const deletedGallery = await tx.galleryItem.deleteMany({
      where: {
        OR: [
          { userId: { notIn: SEED_USER_IDS } },
          { serviceId: { not: null, notIn: SEED_SERVICE_IDS } },
        ],
      },
    });
    console.log('   - galleryItems (testowe):', deletedGallery.count);

    // 9. Specjalizacje — usuwamy tylko te do user-ów/usług testowych.
    const deletedEmpServices = await tx.employeeService.deleteMany({
      where: {
        OR: [
          { userId: { notIn: SEED_USER_IDS } },
          { serviceId: { notIn: SEED_SERVICE_IDS } },
        ],
      },
    });
    console.log('   - employeeServices (testowe):', deletedEmpServices.count);

    // 10. Grafiki — tylko dla user-ów testowych
    const deletedSchedules = await tx.schedule.deleteMany({
      where: { userId: { notIn: SEED_USER_IDS } },
    });
    console.log('   - schedules (testowe):', deletedSchedules.count);

    // 11. User-y testowi
    const deletedUsers = await tx.user.deleteMany({
      where: { id: { notIn: SEED_USER_IDS } },
    });
    console.log('   - users (poza 1-7):', deletedUsers.count);

    // 12. Usługi testowe
    const deletedServices = await tx.service.deleteMany({
      where: { id: { notIn: SEED_SERVICE_IDS } },
    });
    console.log('   - services (poza 1-10):', deletedServices.count);
  });

  // Stan końcowy
  console.log('\n📊 Stan po czyszczeniu:');
  console.table({
    users: await prisma.user.count(),
    services: await prisma.service.count(),
    clients: await prisma.client.count(),
    appointments: await prisma.appointment.count(),
    appointmentServices: await prisma.appointmentService.count(),
    notes: await prisma.note.count(),
    clientMainNotes: await prisma.clientMainNote.count(),
    loyaltyCards: await prisma.loyaltyCard.count(),
    commissionRules: await prisma.commissionRule.count(),
    employeeServices: await prisma.employeeService.count(),
    schedules: await prisma.schedule.count(),
    scheduleExceptions: await prisma.scheduleException.count(),
    galleryItems: await prisma.galleryItem.count(),
    notifications: await prisma.notification.count(),
    auditLogs: await prisma.auditLog.count(),
    refreshTokens: await prisma.refreshToken.count(),
  });

  console.log('\n✅ Czyszczenie zakończone.');
}

main()
  .catch((e) => {
    console.error('❌ Błąd:', e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
