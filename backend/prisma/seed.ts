/* eslint-disable no-console */
// =====================================================================
// Seed bazy danych — Faza 1
// Generuje:
//   - 1 admin
//   - 2 recepcjonistki
//   - 2 fryzjerów + 2 kosmetyczki
//   - 10 usług (5 fryzjer + 5 kosmetyka)
//   - Specjalizacje (mapowanie pracownik <-> usługa)
//   - Zróżnicowane grafiki tygodniowe (Schedule)
//
// Hasło testowe dla wszystkich kont: "Mopr2026" (DEV ONLY — zmień przed produkcją!)
// =====================================================================

import { PrismaClient, Prisma } from '@prisma/client';
import bcrypt from 'bcrypt';
import { seedGalleryForBookableEmployees } from './seed-gallery.js';

// SQLite + Prisma 5 nie wspiera enumów — używamy string literals.
// Źródło prawdy dozwolonych wartości: packages/shared/src/index.ts (RoleSchema).
type Role = 'ADMIN' | 'RECEPTION' | 'EMPLOYEE';

const prisma = new PrismaClient();

const TEST_PASSWORD = 'Mopr2026';
const BCRYPT_COST = 12;

// Numery dni tygodnia: 0=niedziela, 1=pn, 2=wt, 3=śr, 4=czw, 5=pt, 6=sob

type ScheduleEntry = { weekday: number; startTime: string; endTime: string };

type SeedUser = {
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  bookable?: boolean; // false dla admina/recepcji, true dla wykonujących usługi
  color?: string;
  bio?: string;
  schedule?: ScheduleEntry[];
  serviceNames?: string[]; // nazwy usług, do których pracownik ma specjalizację
};

type SeedService = {
  name: string;
  description: string;
  durationMinutes: number;
  price: string; // string -> Decimal
  category: 'Fryzjer' | 'Kosmetyka';
};

// ---------------------------------------------------------------------
// Definicje danych
// ---------------------------------------------------------------------

const SERVICES: SeedService[] = [
  // Fryzjer
  {
    name: 'Strzyżenie damskie',
    description: 'Klasyczne strzyżenie damskie z mycia i suszenia.',
    durationMinutes: 60,
    price: '120.00',
    category: 'Fryzjer',
  },
  {
    name: 'Strzyżenie męskie',
    description: 'Strzyżenie męskie maszynką lub nożyczkami.',
    durationMinutes: 30,
    price: '60.00',
    category: 'Fryzjer',
  },
  {
    name: 'Koloryzacja',
    description: 'Koloryzacja jednolita na całej długości włosów.',
    durationMinutes: 120,
    price: '250.00',
    category: 'Fryzjer',
  },
  {
    name: 'Refleksy / pasemka',
    description: 'Refleksy lub pasemka — rozjaśnienie pasm.',
    durationMinutes: 150,
    price: '300.00',
    category: 'Fryzjer',
  },
  {
    name: 'Modelowanie / suszenie',
    description: 'Modelowanie fryzury z mycia i suszenia.',
    durationMinutes: 30,
    price: '50.00',
    category: 'Fryzjer',
  },
  // Kosmetyka
  {
    name: 'Manicure hybrydowy',
    description: 'Manicure z lakierem hybrydowym.',
    durationMinutes: 90,
    price: '150.00',
    category: 'Kosmetyka',
  },
  {
    name: 'Pedicure klasyczny',
    description: 'Pedicure klasyczny z malowaniem.',
    durationMinutes: 75,
    price: '130.00',
    category: 'Kosmetyka',
  },
  {
    name: 'Oczyszczanie twarzy',
    description: 'Profesjonalne oczyszczanie twarzy + maska.',
    durationMinutes: 60,
    price: '180.00',
    category: 'Kosmetyka',
  },
  {
    name: 'Henna brwi i rzęs',
    description: 'Regulacja brwi + henna brwi i rzęs.',
    durationMinutes: 30,
    price: '60.00',
    category: 'Kosmetyka',
  },
  {
    name: 'Depilacja woskiem (nogi)',
    description: 'Depilacja całych nóg woskiem.',
    durationMinutes: 45,
    price: '100.00',
    category: 'Kosmetyka',
  },
];

const ALL_FRYZJER = [
  'Strzyżenie damskie',
  'Strzyżenie męskie',
  'Koloryzacja',
  'Refleksy / pasemka',
  'Modelowanie / suszenie',
];

// Paulina — bez koloryzacji i refleksów (3 z 5)
const PAULINA_FRYZJER = ['Strzyżenie damskie', 'Strzyżenie męskie', 'Modelowanie / suszenie'];

const ALL_KOSMETYKA = [
  'Manicure hybrydowy',
  'Pedicure klasyczny',
  'Oczyszczanie twarzy',
  'Henna brwi i rzęs',
  'Depilacja woskiem (nogi)',
];

// Magdalena — bez pedicure (4 z 5)
const MAGDA_KOSMETYKA = ALL_KOSMETYKA.filter((s) => s !== 'Pedicure klasyczny');

const USERS: SeedUser[] = [
  // Admin (bez specjalizacji i grafiku — zarządza, nie wykonuje usług)
  {
    email: 'anna.kowalska@tatanga.eu',
    firstName: 'Anna',
    lastName: 'Kowalska',
    role: 'ADMIN',
    color: '#6366f1',
    bio: 'Właścicielka studia.',
  },
  // Recepcja 1: Maria — pn-pt 8-16, sob 9-14
  {
    email: 'maria.nowak@tatanga.eu',
    firstName: 'Maria',
    lastName: 'Nowak',
    role: 'RECEPTION',
    color: '#06b6d4',
    schedule: [
      { weekday: 1, startTime: '08:00', endTime: '16:00' },
      { weekday: 2, startTime: '08:00', endTime: '16:00' },
      { weekday: 3, startTime: '08:00', endTime: '16:00' },
      { weekday: 4, startTime: '08:00', endTime: '16:00' },
      { weekday: 5, startTime: '08:00', endTime: '16:00' },
      { weekday: 6, startTime: '09:00', endTime: '14:00' },
    ],
  },
  // Recepcja 2: Joanna — pn-pt 12-20
  {
    email: 'joanna.wisniewska@tatanga.eu',
    firstName: 'Joanna',
    lastName: 'Wiśniewska',
    role: 'RECEPTION',
    color: '#14b8a6',
    schedule: [
      { weekday: 1, startTime: '12:00', endTime: '20:00' },
      { weekday: 2, startTime: '12:00', endTime: '20:00' },
      { weekday: 3, startTime: '12:00', endTime: '20:00' },
      { weekday: 4, startTime: '12:00', endTime: '20:00' },
      { weekday: 5, startTime: '12:00', endTime: '20:00' },
    ],
  },
  // Fryzjer 1: Tomasz — pn-pt 9-17, sob 9-14, wszystkie usługi fryzjerskie
  {
    email: 'tomasz.lewandowski@tatanga.eu',
    firstName: 'Tomasz',
    lastName: 'Lewandowski',
    role: 'EMPLOYEE',
    bookable: true,
    color: '#f59e0b',
    bio: 'Stylista z 10-letnim doświadczeniem.',
    schedule: [
      { weekday: 1, startTime: '09:00', endTime: '17:00' },
      { weekday: 2, startTime: '09:00', endTime: '17:00' },
      { weekday: 3, startTime: '09:00', endTime: '17:00' },
      { weekday: 4, startTime: '09:00', endTime: '17:00' },
      { weekday: 5, startTime: '09:00', endTime: '17:00' },
      { weekday: 6, startTime: '09:00', endTime: '14:00' },
    ],
    serviceNames: ALL_FRYZJER,
  },
  // Fryzjer 2: Paulina — wt-sob 11-19, 3 z 5 usług fryzjerskich
  {
    email: 'paulina.kaminska@tatanga.eu',
    firstName: 'Paulina',
    lastName: 'Kamińska',
    role: 'EMPLOYEE',
    bookable: true,
    color: '#ef4444',
    bio: 'Specjalistka strzyżeń klasycznych i upięć ślubnych.',
    schedule: [
      { weekday: 2, startTime: '11:00', endTime: '19:00' },
      { weekday: 3, startTime: '11:00', endTime: '19:00' },
      { weekday: 4, startTime: '11:00', endTime: '19:00' },
      { weekday: 5, startTime: '11:00', endTime: '19:00' },
      { weekday: 6, startTime: '11:00', endTime: '19:00' },
    ],
    serviceNames: PAULINA_FRYZJER,
  },
  // Kosmetyczka 1: Katarzyna — pn-pt 10-18, sob 9-15, wszystkie kosmetyczne
  {
    email: 'katarzyna.kowalczyk@tatanga.eu',
    firstName: 'Katarzyna',
    lastName: 'Kowalczyk',
    role: 'EMPLOYEE',
    bookable: true,
    color: '#ec4899',
    bio: 'Kosmetyczka, manicurzystka.',
    schedule: [
      { weekday: 1, startTime: '10:00', endTime: '18:00' },
      { weekday: 2, startTime: '10:00', endTime: '18:00' },
      { weekday: 3, startTime: '10:00', endTime: '18:00' },
      { weekday: 4, startTime: '10:00', endTime: '18:00' },
      { weekday: 5, startTime: '10:00', endTime: '18:00' },
      { weekday: 6, startTime: '09:00', endTime: '15:00' },
    ],
    serviceNames: ALL_KOSMETYKA,
  },
  // Kosmetyczka 2: Magdalena — zmienne godziny, 4 z 5 usług (bez pedicure)
  {
    email: 'magdalena.zielinska@tatanga.eu',
    firstName: 'Magdalena',
    lastName: 'Zielińska',
    role: 'EMPLOYEE',
    bookable: true,
    color: '#a855f7',
    bio: 'Specjalistka oczyszczania twarzy i pielęgnacji brwi.',
    schedule: [
      { weekday: 1, startTime: '09:00', endTime: '13:00' },
      { weekday: 2, startTime: '14:00', endTime: '20:00' },
      { weekday: 3, startTime: '09:00', endTime: '13:00' },
      { weekday: 4, startTime: '14:00', endTime: '20:00' },
      { weekday: 5, startTime: '09:00', endTime: '13:00' },
      { weekday: 6, startTime: '10:00', endTime: '16:00' },
    ],
    serviceNames: MAGDA_KOSMETYKA,
  },
];

// ---------------------------------------------------------------------
// Procedura seedująca
// ---------------------------------------------------------------------

async function main() {
  console.log('🌱 Seed start');

  // 1. Czyścimy w odwrotnej kolejności zależności (idempotentne ponowne seedowanie)
  console.log('  ↳ czyszczę istniejące dane testowe…');
  await prisma.scheduleException.deleteMany();
  await prisma.schedule.deleteMany();
  await prisma.employeeService.deleteMany();
  await prisma.refreshToken.deleteMany();
  await prisma.note.deleteMany();
  await prisma.appointmentService.deleteMany();
  await prisma.appointment.deleteMany();
  await prisma.loyaltyCard.deleteMany();
  await prisma.clientMainNote.deleteMany();
  await prisma.client.deleteMany();
  await prisma.commissionRule.deleteMany();
  await prisma.galleryItem.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.user.deleteMany();
  await prisma.service.deleteMany();

  // 2. Hash hasła
  const passwordHash = await bcrypt.hash(TEST_PASSWORD, BCRYPT_COST);

  // 3. Usługi
  console.log('  ↳ tworzę usługi…');
  const serviceMap = new Map<string, number>();
  for (const svc of SERVICES) {
    const created = await prisma.service.create({
      data: {
        name: svc.name,
        description: svc.description,
        durationMinutes: svc.durationMinutes,
        price: new Prisma.Decimal(svc.price),
        category: svc.category,
        active: true,
      },
    });
    serviceMap.set(svc.name, created.id);
  }
  console.log(`     OK: ${serviceMap.size} usług`);

  // 4. Użytkownicy + grafiki + specjalizacje
  console.log('  ↳ tworzę użytkowników, grafiki i specjalizacje…');
  for (const u of USERS) {
    const user = await prisma.user.create({
      data: {
        email: u.email,
        passwordHash,
        firstName: u.firstName,
        lastName: u.lastName,
        role: u.role,
        bookable: u.bookable ?? false,
        active: true,
        color: u.color,
        bio: u.bio,
      },
    });

    // Grafik
    if (u.schedule?.length) {
      await prisma.schedule.createMany({
        data: u.schedule.map((s) => ({
          userId: user.id,
          weekday: s.weekday,
          startTime: s.startTime,
          endTime: s.endTime,
        })),
      });
    }

    // Specjalizacje
    if (u.serviceNames?.length) {
      const ids = u.serviceNames.map((name) => {
        const id = serviceMap.get(name);
        if (id == null) throw new Error(`Brak usługi w mapie: ${name}`);
        return id;
      });
      await prisma.employeeService.createMany({
        data: ids.map((serviceId) => ({ userId: user.id, serviceId })),
      });
    }
  }
  console.log(`     OK: ${USERS.length} użytkowników`);

  // 5. Galeria portfolio (Faza 16) — placeholdery SVG dla pracowników bookable.
  console.log('  ↳ generuję galerię portfolio (placeholdery SVG)…');
  await seedGalleryForBookableEmployees(prisma);

  // 6. Podsumowanie
  const counts = {
    services: await prisma.service.count(),
    users: await prisma.user.count(),
    schedules: await prisma.schedule.count(),
    employeeServices: await prisma.employeeService.count(),
    galleryItems: await prisma.galleryItem.count(),
  };
  console.log('🌱 Seed zakończony. Podsumowanie:', counts);
  console.log(`   Hasło testowe (wszystkie konta): "${TEST_PASSWORD}"`);
  console.log('   Admin: anna.kowalska@tatanga.eu');
}

main()
  .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
