/**
 * @crm/shared — wspólne typy DTO, schematy zod, enumy ról.
 *
 * Enumy: SQLite + Prisma 5 nie wspiera typu `enum`, więc w bazie trzymamy
 * je jako String. Tutaj jest jedyny punkt prawdy dozwolonych wartości
 * — używany do walidacji w API (zod) i typowania w UI.
 */

import { z } from 'zod';

export const SHARED_PACKAGE_VERSION = '0.1.0';

// ---------------------------------------------------------------------
// Enumy domenowe (string-literal unions + zod)
// ---------------------------------------------------------------------

export const RoleSchema = z.enum(['ADMIN', 'RECEPTION', 'EMPLOYEE']);
export type Role = z.infer<typeof RoleSchema>;
export const ROLES = RoleSchema.options;

export const AppointmentStatusSchema = z.enum([
  'BOOKED',
  'CONFIRMED',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
]);
export type AppointmentStatus = z.infer<typeof AppointmentStatusSchema>;

export const AppointmentSourceSchema = z.enum(['PUBLIC', 'STAFF']);
export type AppointmentSource = z.infer<typeof AppointmentSourceSchema>;

export const NoteVisibilitySchema = z.enum(['EMPLOYEE', 'TEAM']);
export type NoteVisibility = z.infer<typeof NoteVisibilitySchema>;

export const ExceptionTypeSchema = z.enum([
  'VACATION',
  'SICK_LEAVE',
  'TIME_OFF',
  'REPLACE',
  'EXTRA_DAY',
]);
export type ExceptionType = z.infer<typeof ExceptionTypeSchema>;

export const NotificationChannelSchema = z.enum(['SMS', 'EMAIL', 'IN_APP']);
export type NotificationChannel = z.infer<typeof NotificationChannelSchema>;

export const NotificationTypeSchema = z.enum([
  'BOOKING_CONFIRMATION',
  'REMINDER_24H',
  'CANCELLATION',
  'RESCHEDULED',
  'STAFF_NEW_BOOKING',
  'STAFF_CANCELLATION',
  'STAFF_RESCHEDULED',
]);
export type NotificationType = z.infer<typeof NotificationTypeSchema>;

export const NotificationStatusSchema = z.enum(['PENDING', 'SENT', 'FAILED']);
export type NotificationStatus = z.infer<typeof NotificationStatusSchema>;

// ---------------------------------------------------------------------
// Wspólne typy odpowiedzi
// ---------------------------------------------------------------------

export type ApiError = {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
};

export type HealthResponse = {
  ok: boolean;
  service: string;
  version: string;
  timestamp: string;
};

// ---------------------------------------------------------------------
// Auth (Faza 2)
// ---------------------------------------------------------------------

export const LoginRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email('Nieprawidłowy adres e-mail.'),
  password: z.string().min(1, 'Hasło jest wymagane.'),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const AuthUserSchema = z.object({
  id: z.number().int().positive(),
  email: z.string().email(),
  firstName: z.string(),
  lastName: z.string(),
  role: RoleSchema,
  active: z.boolean(),
  bookable: z.boolean(),
  color: z.string().nullable(),
});
export type AuthUser = z.infer<typeof AuthUserSchema>;

export type LoginResponse = {
  user: AuthUser;
  accessToken: string;
  expiresIn: number; // sekundy do wygaśnięcia accessToken
};

export type RefreshResponse = {
  accessToken: string;
  expiresIn: number;
};

export type MeResponse = {
  user: AuthUser;
};

// ---------------------------------------------------------------------
// Wspólne walidatory pól
// ---------------------------------------------------------------------

export const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
const HEX_COLOR_MSG = 'Kolor musi być w formacie #RRGGBB.';

export const PASSWORD_MIN_LENGTH = 8;
const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Hasło musi mieć co najmniej ${PASSWORD_MIN_LENGTH} znaków.`)
  .max(72, 'Hasło może mieć najwyżej 72 znaki.'); // bcrypt limit

const colorSchema = z
  .string()
  .regex(HEX_COLOR_REGEX, HEX_COLOR_MSG)
  .nullable()
  .optional();

const trimmedNonEmpty = (label: string, max = 100) =>
  z.string().trim().min(1, `${label} jest wymagane.`).max(max);

// ---------------------------------------------------------------------
// Faza 4 — Users (panel pracowniczy)
// ---------------------------------------------------------------------

/** Filtr listy użytkowników (admin). */
export const UserListQuerySchema = z.object({
  active: z
    .enum(['true', 'false', 'all'])
    .optional()
    .default('true'),
  role: RoleSchema.optional(),
  search: z.string().trim().max(100).optional(),
});
export type UserListQuery = z.infer<typeof UserListQuerySchema>;

export const UserCreateSchema = z.object({
  email: z.string().trim().toLowerCase().email('Nieprawidłowy adres e-mail.'),
  password: passwordSchema,
  firstName: trimmedNonEmpty('Imię', 50),
  lastName: trimmedNonEmpty('Nazwisko', 80),
  role: RoleSchema,
  bookable: z.boolean().optional().default(false),
  color: colorSchema,
  bio: z.string().trim().max(500).nullable().optional(),
});
export type UserCreateRequest = z.infer<typeof UserCreateSchema>;

export const UserUpdateSchema = z
  .object({
    email: z.string().trim().toLowerCase().email('Nieprawidłowy adres e-mail.').optional(),
    firstName: trimmedNonEmpty('Imię', 50).optional(),
    lastName: trimmedNonEmpty('Nazwisko', 80).optional(),
    role: RoleSchema.optional(),
    active: z.boolean().optional(),
    bookable: z.boolean().optional(),
    color: colorSchema,
    bio: z.string().trim().max(500).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Brak pól do zaktualizowania.' });
export type UserUpdateRequest = z.infer<typeof UserUpdateSchema>;

export const PasswordResetSchema = z.object({
  password: passwordSchema,
});
export type PasswordResetRequest = z.infer<typeof PasswordResetSchema>;

/** PUT /users/:id/services — pełna podmiana listy specjalizacji. */
export const UserServicesUpdateSchema = z.object({
  serviceIds: z.array(z.number().int().positive()).max(200),
});
export type UserServicesUpdateRequest = z.infer<typeof UserServicesUpdateSchema>;

export type UserListItem = {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  active: boolean;
  bookable: boolean;
  color: string | null;
  bio: string | null;
  servicesCount: number;
  createdAt: string;
  updatedAt: string;
};

export type UserDetail = Omit<UserListItem, 'servicesCount'> & {
  serviceIds: number[];
};

/**
 * Skrócony katalog pracowników — dla modułów, które potrzebują wybrać "kto"
 * (grafik, wizyty, raporty) bez dostępu do pełnych danych HR. Endpoint
 * `GET /users/directory` zwraca to wszystkim zalogowanym (matryca uprawnień
 * F4 ogranicza pełny `GET /users` do admina, ale RECEPTION musi móc wybrać
 * pracownika np. przy ustawianiu urlopu).
 *
 * Filtr `?bookable=true` zwraca tylko pracowników, którzy wykonują usługi
 * (kalendarz wizyt, portal publiczny). Bez filtra — wszyscy aktywni
 * (np. grafik recepcji też trzeba móc edytować).
 */
export type UserDirectoryItem = {
  id: number;
  firstName: string;
  lastName: string;
  role: Role;
  bookable: boolean;
  color: string | null;
  active: boolean;
};

export const UserDirectoryQuerySchema = z.object({
  bookable: z.enum(['true', 'false']).optional(),
});
export type UserDirectoryQuery = z.infer<typeof UserDirectoryQuerySchema>;

// ---------------------------------------------------------------------
// Faza 4 — Services (katalog usług)
// ---------------------------------------------------------------------

const priceSchema = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === 'number' ? v.toFixed(2) : v.trim()))
  .pipe(
    z
      .string()
      .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Cena musi być liczbą (np. 120.00).')
      .refine((v) => Number(v) >= 0, 'Cena nie może być ujemna.'),
  );

export const ServiceCreateSchema = z.object({
  name: trimmedNonEmpty('Nazwa', 120),
  description: z.string().trim().max(1000).nullable().optional(),
  durationMinutes: z
    .number()
    .int('Czas trwania musi być pełnymi minutami.')
    .min(5, 'Minimalny czas trwania to 5 minut.')
    .max(8 * 60, 'Maksymalny czas trwania to 8 godzin.'),
  price: priceSchema,
  category: z.string().trim().max(60).nullable().optional(),
});
export type ServiceCreateRequest = z.infer<typeof ServiceCreateSchema>;

export const ServiceUpdateSchema = z
  .object({
    name: trimmedNonEmpty('Nazwa', 120).optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    durationMinutes: z
      .number()
      .int()
      .min(5)
      .max(8 * 60)
      .optional(),
    price: priceSchema.optional(),
    category: z.string().trim().max(60).nullable().optional(),
    active: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Brak pól do zaktualizowania.' });
export type ServiceUpdateRequest = z.infer<typeof ServiceUpdateSchema>;

export const ServiceListQuerySchema = z.object({
  active: z.enum(['true', 'false', 'all']).optional().default('true'),
  category: z.string().trim().max(60).optional(),
  search: z.string().trim().max(100).optional(),
});
export type ServiceListQuery = z.infer<typeof ServiceListQuerySchema>;

export type ServiceItem = {
  id: number;
  name: string;
  description: string | null;
  durationMinutes: number;
  price: string; // Decimal jako string, np. "120.00"
  category: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
};

// ---------------------------------------------------------------------
// Faza 5 — Clients (klienci salonu, bez konta)
// ---------------------------------------------------------------------

/**
 * Numer telefonu — wymagany. Akceptujemy dowolne znaki na wejściu (cyfry,
 * spacje, myślniki, +, nawiasy); normalizację do E.164 robi backend
 * przez libphonenumber-js (domyślny region: PL).
 *
 * Tu tylko podstawowa walidacja długości — żeby nie puszczać pustych
 * stringów ani ekstremalnie długich payloadów. Rzeczywista poprawność
 * weryfikowana po normalizacji.
 */
const phoneInputSchema = z
  .string()
  .trim()
  .min(6, 'Numer telefonu jest wymagany.')
  .max(32, 'Numer telefonu jest za długi.');

const emailOptionalSchema = z
  .union([z.literal(''), z.string().trim().toLowerCase().email('Nieprawidłowy adres e-mail.')])
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional();

export const ClientCreateSchema = z.object({
  firstName: trimmedNonEmpty('Imię', 50),
  lastName: z.string().trim().max(80).nullable().optional(),
  phone: phoneInputSchema,
  email: emailOptionalSchema,
  marketingConsent: z.boolean().optional().default(false),
  rodoConsent: z.boolean().optional().default(false),
});
export type ClientCreateRequest = z.infer<typeof ClientCreateSchema>;

export const ClientUpdateSchema = z
  .object({
    firstName: trimmedNonEmpty('Imię', 50).optional(),
    lastName: z.string().trim().max(80).nullable().optional(),
    phone: phoneInputSchema.optional(),
    email: emailOptionalSchema,
    marketingConsent: z.boolean().optional(),
    rodoConsent: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Brak pól do zaktualizowania.' });
export type ClientUpdateRequest = z.infer<typeof ClientUpdateSchema>;

export const ClientListQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  includeAnonymized: z.enum(['true', 'false']).optional().default('false'),
});
export type ClientListQuery = z.infer<typeof ClientListQuerySchema>;

export type ClientListItem = {
  id: number;
  firstName: string;
  lastName: string | null;
  phone: string; // E.164
  email: string | null;
  marketingConsent: boolean;
  rodoConsent: boolean;
  anonymizedAt: string | null;
  appointmentsCount: number;
  /**
   * Faza 18: skrócony podgląd głównej notatki klienta — tylko jeśli viewer
   * ma uprawnienia do jej zobaczenia (visibility=TEAM lub viewer = autor
   * lub ADMIN). NULL gdy notatki nie ma lub viewer jej nie widzi.
   */
  mainNote: ClientMainNotePreview | null;
  createdAt: string;
  updatedAt: string;
};

export type ClientDetail = {
  id: number;
  firstName: string;
  lastName: string | null;
  phone: string;
  email: string | null;
  marketingConsent: boolean;
  rodoConsent: boolean;
  rodoConsentAt: string | null;
  anonymizedAt: string | null;
  /**
   * Faza 18: pełna główna notatka klienta — widoczna gdy viewer ma uprawnienia
   * (visibility=TEAM lub viewer = autor lub ADMIN). NULL gdy nie istnieje
   * lub viewer jej nie widzi.
   */
  mainNote: ClientMainNote | null;
  createdAt: string;
  updatedAt: string;
};

export type ClientListResponse = {
  items: ClientListItem[];
  total: number;
  page: number;
  pageSize: number;
};

/**
 * Normalizuje tekst do porównań wyszukiwarki (case-insensitive,
 * bez polskich diakrytyków). NFD rozkłada większość znaków
 * (ą/ć/ę/ń/ó/ś/ź/ż → litera + combining mark, marka usuwana regexem),
 * ale `Ł/ł` to osobny code point bez dekompozycji — podmieniamy ręcznie.
 *
 * Stosowane:
 *   - przy budowie kolumny `Client.searchKey` (po stronie BE),
 *   - przy normalizacji query użytkownika przed `contains`.
 *
 * Przykłady:
 *   "Wójcik"  → "wojcik"
 *   "Łukasz"  → "lukasz"
 *   "Żarówa"  → "zarowa"
 */
const COMBINING_MARKS = new RegExp('[\\u0300-\\u036f]', 'g');

export function normalizeSearch(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .replace(/ł/g, 'l');
}

/** Eksport danych klienta (RODO art. 20). */
export type ClientExport = {
  client: ClientDetail;
  appointments: Array<{
    id: number;
    startAt: string;
    endAt: string;
    status: AppointmentStatus;
    employeeId: number;
    totalPrice: string;
    services: Array<{ name: string; durationMinutes: number; price: string }>;
  }>;
  exportedAt: string;
};

// ---------------------------------------------------------------------
// Faza 6 — Grafiki pracy + wyjątki
// ---------------------------------------------------------------------

/**
 * Format godziny "HH:MM" w 24h. Wymuszone zero-padding (np. "09:00", "17:30")
 * — dzięki temu porównania jako stringi działają jak porównania czasowe.
 */
export const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const TIME_MSG = 'Godzina musi być w formacie HH:MM (np. 09:00).';

const timeStringSchema = z.string().regex(TIME_REGEX, TIME_MSG);

/** Dni tygodnia: 0=niedziela, 1=poniedziałek, …, 6=sobota (zgodnie z `Date.getDay()`). */
export const WeekdaySchema = z.number().int().min(0).max(6);
export type Weekday = z.infer<typeof WeekdaySchema>;

/**
 * Pojedynczy blok pracy w danym dniu tygodnia. Pracownik może mieć w jednym
 * dniu N bloków (np. 09:00–13:00 i 15:00–19:00 z przerwą obiadową).
 *
 * Walidacja `endTime > startTime` jest po stronie schematu, kolizja bloków
 * w obrębie dnia — w warstwie service'u (zna kontekst całego tygodnia).
 */
export const ScheduleBlockSchema = z
  .object({
    weekday: WeekdaySchema,
    startTime: timeStringSchema,
    endTime: timeStringSchema,
  })
  .refine((b) => b.endTime > b.startTime, {
    message: 'Koniec pracy musi być po jej początku.',
    path: ['endTime'],
  });
export type ScheduleBlock = z.infer<typeof ScheduleBlockSchema>;

/** PUT /schedules/:userId — zastępuje pełen tygodniowy grafik (MVP, jeden aktywny). */
export const WeeklySchedulePutSchema = z.object({
  blocks: z.array(ScheduleBlockSchema).max(7 * 8, 'Za dużo bloków pracy.'),
});
export type WeeklySchedulePut = z.infer<typeof WeeklySchedulePutSchema>;

export type WeeklyScheduleResponse = {
  userId: number;
  blocks: Array<ScheduleBlock & { id: number }>;
};

/**
 * Wyjątek w grafiku — urlop / L4 / wolne / inne godziny / dodatkowy dzień.
 * - VACATION / SICK_LEAVE / TIME_OFF: pracownik niedostępny w `date`.
 *   `startTime`/`endTime` ignorowane.
 * - REPLACE: dla `date` zastępujemy okno pracy pochodzące ze stałego grafiku
 *   (`startTime`/`endTime` wymagane).
 * - EXTRA_DAY: dodajemy dzień pracy, którego nie ma w stałym grafiku
 *   (`startTime`/`endTime` wymagane).
 */
export const ScheduleExceptionCreateSchema = z
  .object({
    userId: z.number().int().positive(),
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data musi być w formacie YYYY-MM-DD.'),
    type: ExceptionTypeSchema,
    startTime: timeStringSchema.optional(),
    endTime: timeStringSchema.optional(),
    reason: z.string().trim().max(500).nullable().optional(),
  })
  .superRefine((v, ctx) => {
    const needsTime = v.type === 'REPLACE' || v.type === 'EXTRA_DAY';
    if (needsTime) {
      if (!v.startTime) {
        ctx.addIssue({
          code: 'custom',
          message: 'Dla REPLACE / EXTRA_DAY wymagana jest godzina rozpoczęcia.',
          path: ['startTime'],
        });
      }
      if (!v.endTime) {
        ctx.addIssue({
          code: 'custom',
          message: 'Dla REPLACE / EXTRA_DAY wymagana jest godzina zakończenia.',
          path: ['endTime'],
        });
      }
      if (v.startTime && v.endTime && v.endTime <= v.startTime) {
        ctx.addIssue({
          code: 'custom',
          message: 'Koniec pracy musi być po jej początku.',
          path: ['endTime'],
        });
      }
    }
  });
export type ScheduleExceptionCreate = z.infer<typeof ScheduleExceptionCreateSchema>;

export const ScheduleExceptionListQuerySchema = z.object({
  userId: z.coerce.number().int().positive().optional(),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data musi być w formacie YYYY-MM-DD.')
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data musi być w formacie YYYY-MM-DD.')
    .optional(),
});
export type ScheduleExceptionListQuery = z.infer<typeof ScheduleExceptionListQuerySchema>;

export type ScheduleExceptionItem = {
  id: number;
  userId: number;
  date: string; // ISO YYYY-MM-DD (znormalizowane do 00:00 UTC w bazie)
  type: ExceptionType;
  startTime: string | null;
  endTime: string | null;
  reason: string | null;
};

/**
 * Skrót kolidującej wizyty — payload `details` przy 409, kiedy próbujemy
 * dodać nieobecność (VACATION/SICK_LEAVE/TIME_OFF) na dzień, w którym
 * pracownik ma już zarezerwowane wizyty (BOOKED/CONFIRMED).
 */
export type ConflictingAppointment = {
  id: number;
  startAt: string; // ISO
  endAt: string;
  status: AppointmentStatus;
  clientName: string;
};

// ---------------------------------------------------------------------
// Faza 7 — Wizyty (wewnętrzny kalendarz)
// ---------------------------------------------------------------------

/**
 * ISO 8601 datetime z opcjonalną strefą. Frontend wysyła pełen ISO
 * (np. "2026-05-12T10:30:00+02:00" lub "...Z"). Zod tylko sprawdza,
 * że Date.parse zwraca poprawny moment.
 */
const isoDateTimeSchema = z
  .string()
  .min(10)
  .refine((v) => !Number.isNaN(Date.parse(v)), {
    message: 'Nieprawidłowy format daty/czasu (oczekiwane ISO 8601).',
  });

const isoDateOnlySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data musi być w formacie YYYY-MM-DD.');

/**
 * Pojedyncza usługa w wizycie (wejście). `order` opcjonalny — jeśli
 * pominięte, backend nadaje kolejność wg pozycji w tablicy.
 */
export const AppointmentServiceInputSchema = z.object({
  serviceId: z.number().int().positive(),
  order: z.number().int().min(0).max(50).optional(),
});
export type AppointmentServiceInput = z.infer<typeof AppointmentServiceInputSchema>;

/**
 * POST /appointments — utworzenie wizyty z panelu (source=STAFF).
 * `force=true` pozwala zignorować ostrzeżenia walidacji biznesowej
 * (poza grafikiem / kolizja / urlop / pracownik bez specjalizacji).
 * Walidacja techniczna (istnienie zasobów, format daty) zawsze obowiązuje.
 */
export const AppointmentCreateSchema = z.object({
  clientId: z.number().int().positive(),
  employeeId: z.number().int().positive(),
  startAt: isoDateTimeSchema,
  services: z.array(AppointmentServiceInputSchema).min(1, 'Wizyta wymaga co najmniej jednej usługi.').max(20),
  status: AppointmentStatusSchema.optional(),
  force: z.boolean().optional(),
});
export type AppointmentCreateRequest = z.infer<typeof AppointmentCreateSchema>;

/**
 * PATCH /appointments/:id — zmiana godziny / pracownika / usług / statusu.
 * Wszystkie pola opcjonalne; pusty obiekt odrzucony. Status COMPLETED /
 * NO_SHOW / CANCELLED przepuszczamy do dedykowanych endpointów (RBAC i
 * dodatkowy stan typu cancelledAt). Tutaj dozwolone tylko BOOKED/CONFIRMED.
 */
export const AppointmentUpdateSchema = z
  .object({
    employeeId: z.number().int().positive().optional(),
    startAt: isoDateTimeSchema.optional(),
    services: z.array(AppointmentServiceInputSchema).min(1).max(20).optional(),
    status: z.enum(['BOOKED', 'CONFIRMED']).optional(),
    force: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.employeeId !== undefined ||
      v.startAt !== undefined ||
      v.services !== undefined ||
      v.status !== undefined,
    { message: 'Brak pól do zaktualizowania.' },
  );
export type AppointmentUpdateRequest = z.infer<typeof AppointmentUpdateSchema>;

/** POST /appointments/:id/cancel */
export const AppointmentCancelSchema = z.object({
  reason: z.string().trim().max(500).nullable().optional(),
});
export type AppointmentCancelRequest = z.infer<typeof AppointmentCancelSchema>;

/**
 * POST /appointments/:id/complete — Faza 19.
 *
 * `force=true` pozwala ADMIN-owi obejść próg OVERDUE_COMPLETION_DAYS
 * (domyślnie 30 dni od `startAt`). Inne role nigdy nie mogą obejść —
 * `force` ignorowane dla nie-ADMIN-a (backend i tak zwróci 409, ale
 * walidacja jest defensywna: ostatecznie decyduje backend).
 *
 * Body może być w ogóle pominięte (`POST /complete` bez payloadu) — wtedy
 * jak dotąd, dla wizyt <30 dni działa identycznie.
 */
export const AppointmentCompleteSchema = z
  .object({
    force: z.boolean().optional(),
  })
  .optional()
  .default({});
export type AppointmentCompleteRequest = z.infer<typeof AppointmentCompleteSchema>;

/**
 * GET /appointments/overdue — lista wizyt BOOKED/CONFIRMED, których
 * `startAt < now`, czyli wizyt do zatwierdzenia (pracownik zapomniał kliknąć
 * „Zakończ" po fakcie).
 *
 * Scope per rola:
 *   - EMPLOYEE: tylko własne (filtr po viewer.id, parametr `employeeId`
 *     ignorowany).
 *   - RECEPTION / ADMIN: wszystkie pracowników, opcjonalny filtr `employeeId`.
 *
 * Sortowanie: `startAt asc` (najstarsze zaległości na górze — żeby nie
 * przeoczyć kart lojalnościowych z dawnymi wizytami).
 */
export const OverdueAppointmentsQuerySchema = z.object({
  employeeId: z.coerce.number().int().positive().optional(),
});
export type OverdueAppointmentsQuery = z.infer<typeof OverdueAppointmentsQuerySchema>;

/** GET /appointments/overdue/count — lekki licznik dla badge w sidebarze. */
export type OverdueCount = {
  count: number;
};

/**
 * GET /appointments?from&to&employeeId&clientId&status
 * - from/to: dni kalendarzowe ("YYYY-MM-DD"), interpretowane jako
 *   [from 00:00, to 23:59:59.999] w strefie procesu. Domyślnie:
 *   ostatnie 7 dni od dziś (bezpieczna wartość, gdyby ktoś zapomniał o filtrze).
 * - status: filtr (lista przez powtórzenie param-u).
 */
export const AppointmentListQuerySchema = z.object({
  from: isoDateOnlySchema.optional(),
  to: isoDateOnlySchema.optional(),
  employeeId: z.coerce.number().int().positive().optional(),
  clientId: z.coerce.number().int().positive().optional(),
  status: AppointmentStatusSchema.optional(),
});
export type AppointmentListQuery = z.infer<typeof AppointmentListQuerySchema>;

/**
 * Ostrzeżenia walidacji biznesowej. Pole `details.warnings` w odpowiedzi 409
 * przy braku flagi `force`. Kod każdego ostrzeżenia jest stabilny — UI mapuje
 * go na komunikat i dialog "zignorować i zapisać?".
 */
export type AppointmentWarning =
  | { code: 'EMPLOYEE_INACTIVE'; message: string }
  | { code: 'EMPLOYEE_NOT_BOOKABLE'; message: string }
  | { code: 'SERVICE_NOT_OFFERED'; serviceIds: number[]; message: string }
  | { code: 'OUT_OF_SCHEDULE'; message: string }
  | { code: 'EXCEPTION_DAY_OFF'; exceptionType: ExceptionType; message: string }
  | { code: 'OVERLAP'; appointments: ConflictingAppointment[]; message: string }
  | { code: 'PAST_DATETIME'; message: string };

export type AppointmentClientSummary = {
  id: number;
  firstName: string;
  lastName: string | null;
  phone: string;
  anonymizedAt: string | null;
  /**
   * Faza 18: podgląd głównej notatki klienta widocznej dla viewera. NULL
   * gdy notatki nie ma lub viewer jej nie widzi (visibility=EMPLOYEE
   * i viewer ≠ autor, ≠ ADMIN).
   */
  mainNote: ClientMainNotePreview | null;
};

export type AppointmentEmployeeSummary = {
  id: number;
  firstName: string;
  lastName: string;
  color: string | null;
};

export type AppointmentServiceSnapshot = {
  id: number;
  serviceId: number;
  name: string;
  durationMinutes: number;
  /** Snapshot ceny po zniżce lojalnościowej (Faza 15). */
  price: string;
  /**
   * Snapshot ceny katalogowej PRZED zniżką (Faza 15). NULL gdy klient nie
   * miał zniżki w momencie tworzenia wizyty albo wizyta pochodzi sprzed F15.
   */
  originalPrice: string | null;
  order: number;
};

/**
 * Pełny DTO wizyty — używamy tego samego kształtu w liście i w detalu
 * (rozsądny rozmiar, jedna podróż do bazy z `include`, brak nadmiernego
 * paginowania — listy będą filtrowane wąskimi oknami czasu).
 */
export type AppointmentItem = {
  id: number;
  clientId: number;
  employeeId: number;
  startAt: string; // ISO
  endAt: string;
  status: AppointmentStatus;
  source: AppointmentSource;
  /** Suma cen pozycji po zniżce lojalnościowej (Faza 15) — to, co klient zapłacił. */
  totalPrice: string;
  totalDuration: number;
  cancelledAt: string | null;
  cancelledReason: string | null;
  /**
   * Faza 19 — moment kliknięcia "Zakończ" (zapis przy przejściu na COMPLETED).
   * `null` dla wizyt aktywnych / anulowanych / no-show. Używane do okna 24h
   * w którym AUTOR (`completedById`) może cofnąć status (ADMIN bez limitu).
   */
  completedAt: string | null;
  completedById: number | null;
  client: AppointmentClientSummary;
  employee: AppointmentEmployeeSummary;
  services: AppointmentServiceSnapshot[];
  /**
   * Snapshot informacji o zniżce lojalnościowej z momentu tworzenia wizyty
   * (Faza 15). `percent=0` i `amount="0.00"` gdy klient nie miał zniżki.
   */
  discount: AppointmentDiscount;
};

/**
 * Stałe statusy używane przy walidacji listy/PATCH:
 * statusy "terminalne" (CANCELLED/COMPLETED/NO_SHOW) ustawiane są wyłącznie
 * przez dedykowane endpointy (`/cancel`, `/complete`, `/no-show`), żeby
 * pilnować audytu i pól `cancelledAt`/`cancelledReason`.
 */
export const APPOINTMENT_TERMINAL_STATUSES: readonly AppointmentStatus[] = [
  'CANCELLED',
  'COMPLETED',
  'NO_SHOW',
] as const;

// ---------------------------------------------------------------------
// Faza 8 — Notatki z wizyt + historia klienta
// ---------------------------------------------------------------------

/**
 * Notatka z wizyty. `visibility`:
 *   - EMPLOYEE — widzi tylko autor i ADMIN (notatka prywatna pracownika).
 *   - TEAM     — widzi cały zespół (RECEPTION/EMPLOYEE/ADMIN).
 *
 * Tworzenie i edycja zgodne z matrycą RBAC sekcji 6 CLAUDE.md:
 *   - autor zawsze może edytować/kasować swoje (bez okna czasowego),
 *   - ADMIN może edytować/kasować dowolne,
 *   - EMPLOYEE może dodawać tylko do własnych wizyt (RBAC F7),
 *   - notatki można dopisywać niezależnie od statusu wizyty
 *     (CANCELLED/NO_SHOW również — np. "klientka odwołała w ostatniej chwili").
 */
export const NoteCreateSchema = z.object({
  body: z.string().trim().min(1, 'Treść notatki jest wymagana.').max(5000),
  visibility: NoteVisibilitySchema.optional().default('EMPLOYEE'),
});
export type NoteCreateRequest = z.infer<typeof NoteCreateSchema>;

export const NoteUpdateSchema = z
  .object({
    body: z.string().trim().min(1, 'Treść notatki jest wymagana.').max(5000).optional(),
    visibility: NoteVisibilitySchema.optional(),
  })
  .refine((v) => v.body !== undefined || v.visibility !== undefined, {
    message: 'Brak pól do zaktualizowania.',
  });
export type NoteUpdateRequest = z.infer<typeof NoteUpdateSchema>;

export type NoteAuthorSummary = {
  id: number;
  firstName: string;
  lastName: string;
};

export type NoteItem = {
  id: number;
  appointmentId: number;
  authorId: number;
  author: NoteAuthorSummary;
  body: string;
  visibility: NoteVisibility;
  createdAt: string;
  updatedAt: string;
};

/**
 * GET /clients/:id/history — wizyty klienta wraz z widocznymi dla viewera
 * notatkami. `search` filtruje po treści notatek (zwracamy wizyty, których
 * przynajmniej jedna widoczna dla viewera notatka pasuje do searcha).
 * Bez `search` zwracamy wszystkie wizyty klienta.
 */
export const ClientHistoryQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ClientHistoryQuery = z.infer<typeof ClientHistoryQuerySchema>;

export type ClientHistoryItem = {
  id: number; // appointmentId
  startAt: string;
  endAt: string;
  status: AppointmentStatus;
  totalPrice: string;
  totalDuration: number;
  employee: AppointmentEmployeeSummary;
  services: Array<{ id: number; name: string; durationMinutes: number; price: string }>;
  notes: NoteItem[];
};

export type ClientHistoryResponse = {
  items: ClientHistoryItem[];
  total: number;
  page: number;
  pageSize: number;
};

// ---------------------------------------------------------------------
// Faza 9 — Publiczny portal rezerwacyjny
// ---------------------------------------------------------------------

/**
 * Lekkie DTO usługi dla portalu publicznego — bez `active`, `createdAt` itp.
 * Zwracamy wyłącznie aktywne usługi (filtr po stronie service'u).
 */
export type PublicServiceItem = {
  id: number;
  name: string;
  description: string | null;
  durationMinutes: number;
  price: string;
  category: string | null;
};

/**
 * Lekkie DTO pracownika dla portalu publicznego — tylko ci aktywni i bookable,
 * którzy wykonują wszystkie wybrane usługi (jeśli `serviceIds` podane). Bez
 * emaila/grafiku — żeby nie ujawniać danych HR.
 */
export type PublicEmployeeItem = {
  id: number;
  firstName: string;
  lastName: string;
  bio: string | null;
  color: string | null;
};

/**
 * GET /public/employees?serviceIds=1,2 — filtr przez CSV w jednym query param.
 * Brak `serviceIds` = wszyscy aktywni bookable.
 */
export const PublicEmployeesQuerySchema = z.object({
  serviceIds: z
    .string()
    .trim()
    .regex(/^\d+(,\d+)*$/, 'serviceIds musi być listą liczb oddzielonych przecinkiem.')
    .optional(),
});
export type PublicEmployeesQuery = z.infer<typeof PublicEmployeesQuerySchema>;

/**
 * GET /public/availability?serviceIds=1,2&employeeId=3&date=YYYY-MM-DD
 *   - `serviceIds` wymagane (CSV),
 *   - `employeeId` opcjonalny — jeśli pominięty, wybieramy pracownika
 *      automatycznie (pierwszy dostępny wg ID, deterministycznie),
 *   - `date` wymagane.
 *
 * Backend egzekwuje:
 *   - data nie wcześniej niż dzisiaj (lokalnie),
 *   - data nie później niż MAX_BOOKING_HORIZON_DAYS od dziś,
 *   - dla `date == today` slot >= now + MIN_LEAD_TIME_MINUTES.
 */
export const PublicAvailabilityQuerySchema = z.object({
  serviceIds: z
    .string()
    .trim()
    .regex(/^\d+(,\d+)*$/, 'serviceIds musi być listą liczb oddzielonych przecinkiem.'),
  employeeId: z.coerce.number().int().positive().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data musi być w formacie YYYY-MM-DD.'),
});
export type PublicAvailabilityQuery = z.infer<typeof PublicAvailabilityQuerySchema>;

/**
 * Pojedynczy wolny slot — pełen ISO datetime (z offsetem). Zawiera
 * `employeeId` nawet gdy klient nie wskazał konkretnego pracownika
 * (backend wybrał deterministycznie). Frontend wyświetla godzinę,
 * a employeeId wysyła z powrotem przy POST.
 */
export type PublicAvailabilitySlot = {
  startAt: string;
  endAt: string;
  employeeId: number;
  employeeFirstName: string;
  employeeLastName: string;
};

export type PublicAvailabilityResponse = {
  date: string;
  slots: PublicAvailabilitySlot[];
};

/**
 * Dane klienta przy rezerwacji publicznej (Faza 9):
 *   - `firstName` i `phone` wymagane (telefon to klucz SMS i unikatowy
 *      identyfikator klienta),
 *   - `lastName` i `email` opcjonalne,
 *   - `rodoConsent` MUSI być `true` (zgoda na przetwarzanie),
 *   - `smsConsent` MUSI być `true` (bez SMS nie wyślemy potwierdzenia),
 *   - `marketingConsent` opcjonalny.
 *
 * Po stronie BE: telefon normalizowany do E.164 (libphonenumber-js).
 * Find-or-create po znormalizowanym telefonie — istniejący klient
 * jest reuse'owany (z aktualizacją imienia, jeśli się zmieniło).
 */
export const PublicBookingClientSchema = z.object({
  firstName: trimmedNonEmpty('Imię', 50),
  lastName: z.string().trim().max(80).nullable().optional(),
  phone: phoneInputSchema,
  email: emailOptionalSchema,
  rodoConsent: z
    .boolean()
    .refine((v) => v === true, 'Wymagana jest zgoda na przetwarzanie danych.'),
  smsConsent: z
    .boolean()
    .refine((v) => v === true, 'Wymagana jest zgoda na komunikację SMS.'),
  marketingConsent: z.boolean().optional().default(false),
});
export type PublicBookingClient = z.infer<typeof PublicBookingClientSchema>;

export const PublicBookingCreateSchema = z.object({
  serviceIds: z.array(z.number().int().positive()).min(1).max(10),
  employeeId: z.number().int().positive(),
  startAt: isoDateTimeSchema,
  client: PublicBookingClientSchema,
});
export type PublicBookingCreateRequest = z.infer<typeof PublicBookingCreateSchema>;

/**
 * Odpowiedź po POST /public/bookings — kompletny opis utworzonej wizyty,
 * z `cancelToken` (UUID v4). UI portalu wyświetla `cancelToken` jako
 * podstrony /rezerwacja/anuluj/:token i /rezerwacja/przesun/:token.
 *
 * Po Fazie 10 ten sam token wjeżdża do treści SMS-a.
 */
export type PublicBookingCreatedResponse = {
  appointmentId: number;
  cancelToken: string;
  cancelTokenExpiresAt: string; // ISO
  startAt: string;
  endAt: string;
  totalPrice: string;
  totalDuration: number;
  employee: { id: number; firstName: string; lastName: string };
  services: Array<{
    id: number;
    serviceId: number;
    name: string;
    durationMinutes: number;
    price: string;
  }>;
};

/**
 * GET /public/bookings/:cancelToken — podgląd rezerwacji po tokenie.
 * Zwraca 404 dla:
 *   - tokena nieistniejącego,
 *   - tokena wygasłego (cancelTokenExpiresAt < now),
 *   - tokena unieważnionego (po cancel ustawiamy cancelToken=null).
 *
 * Status wizyty oddany w polu `status` — dla CANCELLED UI pokazuje
 * "ta wizyta została anulowana", ale w MVP tokeny po cancel są
 * inwalidowane, więc to nie wystąpi (pozostawione dla przyszłej elastyczności).
 */
export type PublicBookingDetail = {
  id: number;
  startAt: string;
  endAt: string;
  status: AppointmentStatus;
  totalPrice: string;
  totalDuration: number;
  employee: { id: number; firstName: string; lastName: string };
  client: { firstName: string; lastName: string | null; phone: string };
  services: Array<{
    id: number;
    serviceId: number;
    name: string;
    durationMinutes: number;
    price: string;
  }>;
};

/** POST /public/bookings/:cancelToken/cancel — bez body. */

/** POST /public/bookings/:cancelToken/reschedule — tylko zmiana terminu. */
export const PublicBookingRescheduleSchema = z.object({
  startAt: isoDateTimeSchema,
});
export type PublicBookingRescheduleRequest = z.infer<typeof PublicBookingRescheduleSchema>;

// ---------------------------------------------------------------------
// Faza 10 — Powiadomienia (SMS + email + in-app)
// ---------------------------------------------------------------------

/**
 * Pojedyncza notyfikacja w panelu (in-app). Pełen obiekt — zarówno
 * dla list kanału IN_APP, jak i (w przyszłości) dla podglądu kolejki SMS/email.
 *
 * `payload` to JSON ze szczegółami szablonu (kompletny tekst, dane wizyty
 * w momencie generowania), zwracany jako string — frontend nie musi go
 * parsować, bo dla in-app `title`/`body` są pre-renderowane przez backend.
 */
export type NotificationItem = {
  id: number;
  channel: NotificationChannel;
  type: NotificationType;
  status: NotificationStatus;
  title: string;
  body: string;
  read: boolean;
  readAt: string | null;
  appointmentId: number | null;
  createdAt: string;
  sentAt: string | null;
};

export type NotificationListResponse = {
  items: NotificationItem[];
  unreadCount: number;
};

export const NotificationListQuerySchema = z.object({
  unreadOnly: z.enum(['true', 'false']).optional().default('false'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type NotificationListQuery = z.infer<typeof NotificationListQuerySchema>;

/**
 * Status providerów powiadomień (ADMIN-only). Endpoint
 * `GET /api/notifications/providers` zwraca aktualną konfigurację
 * (provider, czy aktywny) oraz informację o cenniku — żeby kupujący
 * od razu rozumiał, że SMS to koszt aktywowany dopiero po doładowaniu
 * konta SMSAPI lub podpięciu własnej karty SIM.
 */
export type NotificationProvidersStatus = {
  sms: {
    provider: 'mock' | 'smsapi' | 'gsm';
    active: boolean; // mock = false, smsapi/gsm z poprawnym configiem = true
    pricingNote: string;
    activationNote: string;
  };
  email: {
    provider: 'mock' | 'smtp';
    active: boolean; // smtp z poprawnym configiem = true, mock = false
    fromAddress: string | null;
  };
};

// ---------------------------------------------------------------------
// Faza 13 — Raporty i statystyki (admin)
// ---------------------------------------------------------------------

/**
 * Wspólny zakres dat dla raportów. Oba pola wymagane — UI dostarcza
 * presety (ten miesiąc, ostatnie 7/30 dni, kwartał, custom). Backend
 * interpretuje [from 00:00, to 23:59:59.999] w strefie procesu
 * (Europe/Warsaw), dokładnie tak jak `AppointmentListQuerySchema`.
 *
 * Decyzja Fazy 13: do raportów liczymy WYŁĄCZNIE wizyty COMPLETED,
 * żeby przychód był spójny z przyszłą Fazą 14 (prowizje). NO_SHOW
 * jest brany do osobnego KPI no-show%. CANCELLED i statusy aktywne
 * (BOOKED/CONFIRMED) są pomijane.
 */
export const ReportsRangeQuerySchema = z.object({
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data musi być w formacie YYYY-MM-DD.'),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data musi być w formacie YYYY-MM-DD.'),
});
export type ReportsRangeQuery = z.infer<typeof ReportsRangeQuerySchema>;

/**
 * GET /api/reports/revenue?from&to — przychód w przedziale.
 *
 * `byDay` zwraca listę {date, revenue, appointmentsCount} dla każdego dnia
 * z przedziału (włącznie z dniami zerowymi — łatwiejsze rysowanie wykresu).
 * `noShowRate` to NO_SHOW / (NO_SHOW + COMPLETED) w procentach (0..100,
 * 2 miejsca po przecinku jako string). Gdy mianownik = 0, wartość `null`.
 */
export type ReportRevenueByDay = {
  date: string; // YYYY-MM-DD
  revenue: string; // Decimal jako string "1234.50"
  appointmentsCount: number;
};

export type ReportRevenueResponse = {
  from: string;
  to: string;
  totalRevenue: string;
  appointmentsCount: number; // tylko COMPLETED
  averageAppointmentValue: string; // totalRevenue / appointmentsCount, "0.00" gdy 0
  noShowCount: number;
  noShowRate: string | null; // np. "12.50" lub null gdy brak danych
  byDay: ReportRevenueByDay[];
};

/**
 * GET /api/reports/top-services?from&to&limit=3 — ranking usług po
 * przychodzie (suma `AppointmentService.price` dla wizyt COMPLETED).
 */
export const TopServicesQuerySchema = ReportsRangeQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(50).default(3),
});
export type TopServicesQuery = z.infer<typeof TopServicesQuerySchema>;

export type ReportTopServiceItem = {
  serviceId: number;
  name: string;
  category: string | null;
  count: number; // ile pozycji (AppointmentService) w przedziale
  revenue: string; // suma price
};

export type ReportTopServicesResponse = {
  from: string;
  to: string;
  items: ReportTopServiceItem[];
};

/**
 * GET /api/reports/employees-performance?from&to — per pracownik:
 * liczba wykonanych wizyt, łączny przychód (suma `Appointment.totalPrice`),
 * liczba i % no-show. Bookable=false bez wizyt nie pokazujemy.
 */
export type ReportEmployeePerformanceItem = {
  userId: number;
  firstName: string;
  lastName: string;
  color: string | null;
  appointmentsCount: number; // tylko COMPLETED
  revenue: string;
  averageAppointmentValue: string;
  noShowCount: number;
  noShowRate: string | null; // procent jako string "12.50" lub null
};

export type ReportEmployeesPerformanceResponse = {
  from: string;
  to: string;
  items: ReportEmployeePerformanceItem[];
};

/**
 * GET /api/reports/export?from&to&type=appointments — eksport CSV.
 * Format: jeden wiersz nagłówka + lista wizyt z przedziału.
 *
 * Decyzja Fazy 13: `type=appointments` (jedyny wspierany w MVP) eksportuje
 * WSZYSTKIE wizyty z przedziału (COMPLETED, NO_SHOW, CANCELLED) z kolumną
 * `status`, żeby księgowa filtrowała sobie sama w Excelu. Wartości w PLN
 * z kropką dziesiętną, daty ISO w lokalnym `YYYY-MM-DD HH:MM`.
 */
export const ReportsExportQuerySchema = ReportsRangeQuerySchema.extend({
  type: z.enum(['appointments']).optional().default('appointments'),
});
export type ReportsExportQuery = z.infer<typeof ReportsExportQuerySchema>;

// ---------------------------------------------------------------------
// Faza 14 — Prowizje (commissions)
// ---------------------------------------------------------------------

/**
 * Reguła prowizji per (userId, serviceId|null) z oknem czasowym.
 *
 * Decyzje Fazy 14 (CLAUDE.md sekcja 12 F14 + pytania uzupełniające 2026-05-11):
 *   - `serviceId=null` → stawka BAZOWA (fallback dla każdej usługi pracownika
 *     dla której nie ma reguły per-usługa).
 *   - `percent` ∈ [0..100], maksymalnie 2 miejsca po przecinku. Trzymane
 *     jako string ("30.00") spójnie z polem `price` w `Service`.
 *   - `validFrom` to data początku obowiązywania włącznie (lokalnie, salonowy
 *     dzień). `validTo` (opcjonalne) to data końca obowiązywania włącznie.
 *     Backend zapisuje validFrom=00:00 lokalne dnia X, validTo=23:59:59.999
 *     lokalne dnia Y — porównania z `Appointment.startAt` przez `>=`/`<=`.
 *   - Overlap dla pary (userId, serviceId) blokowany przy POST/PATCH (409).
 *   - Wybór reguły dla pozycji wizyty: najpierw per-usługa, fallback bazowa.
 *   - Brak reguły → pozycja commission=0 + warning (decyzja użytkownika).
 */

const percentInputSchema = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === 'number' ? v.toFixed(2) : v.trim()))
  .pipe(
    z
      .string()
      .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Procent musi być liczbą (np. 30.00).')
      .refine((v) => Number(v) >= 0, 'Procent nie może być ujemny.')
      .refine((v) => Number(v) <= 100, 'Procent nie może przekraczać 100.'),
  );

export const CommissionRuleCreateSchema = z
  .object({
    userId: z.number().int().positive(),
    serviceId: z.number().int().positive().nullable().optional(),
    percent: percentInputSchema,
    validFrom: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data musi być w formacie YYYY-MM-DD.'),
    validTo: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data musi być w formacie YYYY-MM-DD.')
      .nullable()
      .optional(),
  })
  .refine((v) => !v.validTo || v.validTo >= v.validFrom, {
    message: 'Data końcowa musi być >= początkowej.',
    path: ['validTo'],
  });
export type CommissionRuleCreateRequest = z.infer<typeof CommissionRuleCreateSchema>;

/**
 * PATCH — pozwalamy edytować `percent`, `validFrom`, `validTo`. `userId`
 * i `serviceId` są kluczem reguły; ich zmiana = skasuj i utwórz nową.
 * Walidacja overlapu działa też w trybie PATCH (z wykluczeniem id-edytowanego).
 */
export const CommissionRuleUpdateSchema = z
  .object({
    percent: percentInputSchema.optional(),
    validFrom: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data musi być w formacie YYYY-MM-DD.')
      .optional(),
    validTo: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data musi być w formacie YYYY-MM-DD.')
      .nullable()
      .optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Brak pól do zaktualizowania.' });
export type CommissionRuleUpdateRequest = z.infer<typeof CommissionRuleUpdateSchema>;

export const CommissionRuleListQuerySchema = z.object({
  userId: z.coerce.number().int().positive().optional(),
  serviceId: z.coerce.number().int().positive().optional(),
  /** `active=true` — tylko obecnie obowiązujące (validFrom<=today<=validTo|∞). */
  active: z.enum(['true', 'false', 'all']).optional().default('all'),
});
export type CommissionRuleListQuery = z.infer<typeof CommissionRuleListQuerySchema>;

export type CommissionRuleItem = {
  id: number;
  userId: number;
  user: { id: number; firstName: string; lastName: string };
  serviceId: number | null;
  service: { id: number; name: string; category: string | null } | null;
  percent: string; // "30.00"
  validFrom: string; // "YYYY-MM-DD" w strefie lokalnej
  validTo: string | null;
};

/**
 * GET /api/commissions/calculate?userId&month=YYYY-MM
 *   - `userId` wymagane (admin: dowolny; non-admin: tylko własne — backend
 *     zwróci 403 jeśli inne).
 *   - `month` w formacie "YYYY-MM" (przykład: "2026-03").
 *   - Backend interpretuje przedział jako [pierwszy dzień 00:00 lokalnie,
 *     pierwszy dzień następnego miesiąca 00:00 lokalnie) — wizyty z
 *     `startAt` w tym przedziale, status COMPLETED.
 */
export const CommissionCalculateQuerySchema = z.object({
  userId: z.coerce.number().int().positive(),
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Miesiąc musi być w formacie YYYY-MM.'),
});
export type CommissionCalculateQuery = z.infer<typeof CommissionCalculateQuerySchema>;

/**
 * Linia prowizyjna = jedna pozycja AppointmentService z wyliczoną prowizją.
 * `ruleId=null` oznacza, że nie znaleziono reguły (per-usługa ani bazowej)
 * obowiązującej w dniu wizyty — UI pokazuje ostrzeżenie i commission=0.00.
 */
export type CommissionLine = {
  appointmentServiceId: number;
  serviceId: number;
  serviceName: string;
  price: string; // snapshot z AppointmentService
  percent: string | null; // "30.00" lub null gdy brak reguły
  commission: string; // "36.00" lub "0.00"
  ruleId: number | null;
  ruleScope: 'PER_SERVICE' | 'BASE' | null;
};

export type CommissionAppointmentEntry = {
  appointmentId: number;
  startAt: string; // ISO
  endAt: string;
  totalPrice: string; // suma price wizyty (informacyjnie)
  totalCommission: string; // suma commission linii w obrębie wizyty
  client: { id: number; firstName: string; lastName: string | null };
  lines: CommissionLine[];
};

export type CommissionWarning = {
  appointmentId: number;
  appointmentServiceId: number;
  serviceId: number;
  serviceName: string;
  code: 'NO_RULE';
  message: string;
};

export type CommissionCalculationResponse = {
  user: { id: number; firstName: string; lastName: string; color: string | null };
  month: string; // "YYYY-MM"
  from: string; // ISO pierwszego dnia 00:00 lokalnie
  to: string; // ISO pierwszego dnia kolejnego miesiąca 00:00 lokalnie (exclusive)
  /** Czy miesiąc jeszcze trwa (UI pokazuje banner "rozliczenie wstępne"). */
  inProgress: boolean;
  generatedAt: string; // ISO
  summary: {
    appointmentsCount: number; // tylko COMPLETED w przedziale
    totalRevenue: string;
    totalCommission: string;
  };
  items: CommissionAppointmentEntry[];
  warnings: CommissionWarning[];
};

/** GET /api/commissions/export — CSV z liniami prowizyjnymi za miesiąc. */
export const CommissionExportQuerySchema = CommissionCalculateQuerySchema;
export type CommissionExportQuery = z.infer<typeof CommissionExportQuerySchema>;

// ---------------------------------------------------------------------
// Faza 15 — Karty lojalnościowe (system tierowy)
// ---------------------------------------------------------------------

/**
 * Tier ∈ 0 (brak) | 1 (stały klient) | 2 (VIP). Wartości stałe w czasie —
 * raz dopisane do schematu DTO, używane przez backend (snapshot na wizycie)
 * i frontend (badge / tekstowy label).
 */
export const LoyaltyTierSchema = z.union([z.literal(0), z.literal(1), z.literal(2)]);
export type LoyaltyTier = z.infer<typeof LoyaltyTierSchema>;

/**
 * Konfiguracja progów. Backend dostarcza ją w odpowiedzi GET karty
 * (potrzebne UI do podglądu "ile do następnego progu"). Wartości pochodzą
 * z `.env` (LOYALTY_TIER_*_VISITS/PERCENT).
 */
export type LoyaltyTierConfig = {
  tier1: { visits: number; percent: number };
  tier2: { visits: number; percent: number };
};

/**
 * Wyliczenie efektywnej zniżki dla klienta:
 *   - `automaticTier` / `automaticPercent` — wynikają z liczby wizyt
 *   - `manualPercent` — bonus admina (override floor)
 *   - `effectivePercent = max(automaticPercent, manualPercent)`
 *
 * Helper jest pure i nie czyta .env — config wstrzykiwany. Backend trzyma
 * źródło prawdy w env, ale używa tej samej funkcji, żeby UI i serwer
 * liczyły identycznie (UI dostaje `effectivePercent` z backendu, ale chce
 * też wiedzieć "ile do następnego tieru" lokalnie).
 */
export function computeLoyaltyDiscount(
  visitsCount: number,
  manualDiscountPercent: number,
  config: LoyaltyTierConfig,
): {
  automaticTier: LoyaltyTier;
  automaticPercent: number;
  manualPercent: number;
  effectivePercent: number;
} {
  const v = Math.max(0, Math.floor(visitsCount));
  const m = Math.max(0, Math.min(100, Math.floor(manualDiscountPercent)));
  let automaticTier: LoyaltyTier = 0;
  let automaticPercent = 0;
  // Wyższy próg wygrywa (decyzja: tiery się wymieniają, nie kumulują).
  if (v >= config.tier2.visits) {
    automaticTier = 2;
    automaticPercent = config.tier2.percent;
  } else if (v >= config.tier1.visits) {
    automaticTier = 1;
    automaticPercent = config.tier1.percent;
  }
  const effectivePercent = Math.max(automaticPercent, m);
  return {
    automaticTier,
    automaticPercent,
    manualPercent: m,
    effectivePercent,
  };
}

/**
 * GET /api/loyalty/cards/:clientId — pełen widok karty + wyliczona zniżka.
 *
 * `totalSpent` jest sumą `Appointment.totalPrice` (po zniżce) dla wizyt
 * COMPLETED. UI pokazuje ją jako "ile klient u nas wydał".
 *
 * `nextTier` — opcjonalne info: ile wizyt do następnego progu. NULL gdy
 * klient jest już na najwyższym tierze. UI używa do paska postępu.
 */
export type LoyaltyCardDetail = {
  clientId: number;
  visitsCount: number;
  totalSpent: string; // "1234.50"
  manualDiscountPercent: number;
  automaticTier: LoyaltyTier;
  automaticPercent: number;
  effectivePercent: number;
  config: LoyaltyTierConfig;
  nextTier: { tier: LoyaltyTier; visitsRemaining: number; percent: number } | null;
  updatedAt: string;
};

/**
 * PATCH /api/loyalty/cards/:clientId/manual-discount — admin nadaje/zmienia
 * bonus. Wartość 0 czyści override (klient wraca na automatyczny tier).
 * 100 to teoretyczne maksimum (klient płaci 0) — sensowne wartości to 10/20,
 * ale nie blokujemy wyższych z góry (np. promocja "darmowa pierwsza wizyta").
 */
export const LoyaltyManualDiscountUpdateSchema = z.object({
  manualDiscountPercent: z
    .number()
    .int('Procent musi być liczbą całkowitą.')
    .min(0, 'Procent nie może być ujemny.')
    .max(100, 'Procent nie może przekraczać 100.'),
});
export type LoyaltyManualDiscountUpdate = z.infer<typeof LoyaltyManualDiscountUpdateSchema>;

/**
 * Podsumowanie zniżki użytej w konkretnej wizycie. Pojawia się w
 * `AppointmentItem.discount` — UI pokazuje na karcie wizyty "Klient
 * miał 10% zniżki lojalnościowej (stały klient). Zaoszczędził 12,00 zł".
 */
export type AppointmentDiscount = {
  percent: number; // efektywny snapshot z momentu tworzenia
  loyaltyTier: LoyaltyTier; // 0/1/2 (z momentu tworzenia)
  amount: string; // suma (originalPrice - price) z pozycji, "0.00" jeśli brak
  originalTotalPrice: string; // suma originalPrice (lub price dla pre-F15)
};

// ---------------------------------------------------------------------
// Faza 16 — Galeria portfolio pracowników
// ---------------------------------------------------------------------

/**
 * Plik uploadu obsługujemy przez multer (multipart/form-data). Pola
 * `caption` i `serviceId` przychodzą w tej samej formie jako stringi.
 * Ten schemat waliduje payload po przetłumaczeniu (`req.body` po multerze).
 *
 * `serviceId` opcjonalny — pracownik może oznaczyć "to zdjęcie to
 * koloryzacja" lub zostawić puste (ogólne portfolio). Portal publiczny
 * filtruje galerię po wybranych usługach (Faza 16, decyzja użytkownika).
 *
 * Limit `caption` — 200 znaków, krótko (alt-text + ewentualny tytuł).
 */
export const GalleryItemCreateSchema = z.object({
  caption: z
    .string()
    .trim()
    .max(200, 'Opis może mieć najwyżej 200 znaków.')
    .nullable()
    .optional(),
  serviceId: z
    .union([z.string(), z.number()])
    .transform((v) => (typeof v === 'string' ? v.trim() : v))
    .transform((v) => {
      if (v === '' || v === null || v === undefined) return null;
      const n = typeof v === 'number' ? v : Number(v);
      return Number.isFinite(n) ? n : NaN;
    })
    .refine((v) => v === null || (Number.isInteger(v) && v > 0), {
      message: 'serviceId musi być dodatnią liczbą całkowitą lub puste.',
    })
    .nullable()
    .optional(),
});
export type GalleryItemCreateRequest = z.infer<typeof GalleryItemCreateSchema>;

export const GalleryItemUpdateSchema = z
  .object({
    caption: z
      .string()
      .trim()
      .max(200, 'Opis może mieć najwyżej 200 znaków.')
      .nullable()
      .optional(),
    serviceId: z.number().int().positive().nullable().optional(),
    order: z.number().int().min(0).max(10_000).optional(),
  })
  .refine(
    (v) => v.caption !== undefined || v.serviceId !== undefined || v.order !== undefined,
    { message: 'Brak pól do zaktualizowania.' },
  );
export type GalleryItemUpdateRequest = z.infer<typeof GalleryItemUpdateSchema>;

export const GalleryListQuerySchema = z.object({
  userId: z.coerce.number().int().positive().optional(),
  serviceId: z.coerce.number().int().positive().optional(),
});
export type GalleryListQuery = z.infer<typeof GalleryListQuerySchema>;

/**
 * Pełen DTO zdjęcia galerii. `userId` zostaje w polu, żeby UI łatwo
 * filtrowało po właścicielu po stronie klienta (admin patrzy na cudze
 * galerie i potrzebuje wiedzieć czyje to zdjęcie).
 */
export type GalleryItemDto = {
  id: number;
  userId: number;
  imageUrl: string;
  thumbnailUrl: string | null;
  caption: string | null;
  serviceId: number | null;
  /** Lekkie info o usłudze — UI wyświetla nazwę bez dodatkowego fetcha. */
  service: { id: number; name: string; category: string | null } | null;
  order: number;
  createdAt: string;
};

/** Limit liczby zdjęć per pracownik (decyzja Fazy 16, 20). */
export const GALLERY_LIMIT_PER_USER = 20;

// ---------------------------------------------------------------------
// Faza 18 — Główna notatka klienta (jedna na klienta, widoczna przy
// każdej obsłudze klienta: modal wizyty, kafelek w kalendarzu, lista
// klientów, karta klienta).
// ---------------------------------------------------------------------

/**
 * Maks. długość treści głównej notatki klienta. Większa niż w notatkach
 * wizyt (Note: 5000) bo ta jest "katalogowa" — preferencje, alergie,
 * historie, kontekst — i siedzi tam długo. 4000 znaków to ok. 2-3 ekrany
 * tekstu, wystarczająco.
 */
export const CLIENT_MAIN_NOTE_MAX_LENGTH = 4000;

/**
 * Długość fragmentu pokazywanego w listach (`ClientListItem.mainNote`,
 * `AppointmentClientSummary.mainNote`, tooltipy w kalendarzu). Backend
 * zwraca podgląd bez dopisanego "…" — UI sam dorzuca jeśli
 * `bodyPreview.length < fullBody.length`.
 */
export const CLIENT_MAIN_NOTE_PREVIEW_LENGTH = 120;

/**
 * PUT /api/clients/:id/main-note — upsert (jednocześnie create i update).
 * `visibility` opcjonalne — przy create default TEAM (decyzja Fazy 18:
 * standardowy use-case to "wszyscy obsługujący widzą"); przy update brak
 * pola nie zmienia widoczności.
 *
 * `body` pusty po trim → odrzucamy (do zerowania używaj DELETE).
 */
export const ClientMainNoteUpsertSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, 'Treść notatki jest wymagana.')
    .max(
      CLIENT_MAIN_NOTE_MAX_LENGTH,
      `Notatka może mieć najwyżej ${CLIENT_MAIN_NOTE_MAX_LENGTH} znaków.`,
    ),
  visibility: NoteVisibilitySchema.optional(),
});
export type ClientMainNoteUpsertRequest = z.infer<typeof ClientMainNoteUpsertSchema>;

export type ClientMainNoteUserSummary = {
  id: number;
  firstName: string;
  lastName: string;
};

/**
 * Pełen DTO głównej notatki klienta. Pola `author` i `lastEditedBy` osobno,
 * bo "kto pierwszy zapisał" i "kto ostatnio modyfikował" mogą być różnymi
 * osobami (a UI pokazuje to drugie najczęściej).
 *
 * `clientId` jest UNIQUE w bazie — 1:1 z klientem.
 */
export type ClientMainNote = {
  id: number;
  clientId: number;
  body: string;
  visibility: NoteVisibility;
  author: ClientMainNoteUserSummary;
  lastEditedBy: ClientMainNoteUserSummary;
  lastEditedAt: string; // ISO
  createdAt: string; // ISO
  updatedAt: string; // ISO
};

/**
 * Lekki podgląd głównej notatki — używany w listach (kalendarz, lista
 * klientów, summary klienta na wizycie). `bodyPreview` skrócone do
 * `CLIENT_MAIN_NOTE_PREVIEW_LENGTH` znaków (backend tnie po słowach jeśli
 * możliwe, inaczej hard cut). `hasMore=true` gdy podgląd jest krótszy niż
 * pełna treść — UI dorzuca "…".
 */
export type ClientMainNotePreview = {
  bodyPreview: string;
  hasMore: boolean;
  visibility: NoteVisibility;
  lastEditedBy: ClientMainNoteUserSummary;
  lastEditedAt: string; // ISO
};

