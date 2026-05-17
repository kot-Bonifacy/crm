/* eslint-disable no-console */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const users = await prisma.user.findMany({
    select: { id: true, email: true, firstName: true, lastName: true, role: true, bookable: true, active: true, createdAt: true },
    orderBy: { id: 'asc' },
  });
  const services = await prisma.service.findMany({
    select: { id: true, name: true, category: true, active: true, durationMinutes: true, price: true, createdAt: true },
    orderBy: { id: 'asc' },
  });
  const clients = await prisma.client.findMany({
    select: { id: true, firstName: true, lastName: true, phone: true, email: true, anonymizedAt: true, createdAt: true },
    orderBy: { id: 'asc' },
  });
  const appointments = await prisma.appointment.findMany({
    select: {
      id: true,
      startAt: true,
      endAt: true,
      status: true,
      source: true,
      clientId: true,
      employeeId: true,
      totalPrice: true,
      createdAt: true,
    },
    orderBy: { id: 'asc' },
  });
  const notes = await prisma.note.count();
  const mainNotes = await prisma.clientMainNote.count();
  const galleryItems = await prisma.galleryItem.count();
  const schedules = await prisma.schedule.count();
  const exceptions = await prisma.scheduleException.count();
  const notifications = await prisma.notification.count();
  const auditLogs = await prisma.auditLog.count();
  const refreshTokens = await prisma.refreshToken.count();
  const commissionRules = await prisma.commissionRule.count();
  const loyaltyCards = await prisma.loyaltyCard.count();
  const employeeServices = await prisma.employeeService.count();
  const appointmentServices = await prisma.appointmentService.count();

  console.log('===== USERS (' + users.length + ') =====');
  console.table(users);
  console.log('\n===== SERVICES (' + services.length + ') =====');
  console.table(services.map((s) => ({ ...s, price: s.price.toString() })));
  console.log('\n===== CLIENTS (' + clients.length + ') =====');
  console.table(clients);
  console.log('\n===== APPOINTMENTS (' + appointments.length + ') =====');
  console.table(appointments.map((a) => ({ ...a, totalPrice: a.totalPrice.toString() })));
  console.log('\n===== COUNTS =====');
  console.table({
    notes,
    mainNotes,
    galleryItems,
    schedules,
    exceptions,
    notifications,
    auditLogs,
    refreshTokens,
    commissionRules,
    loyaltyCards,
    employeeServices,
    appointmentServices,
  });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
