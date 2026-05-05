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
