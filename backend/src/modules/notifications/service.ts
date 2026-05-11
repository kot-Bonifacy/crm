/**
 * Moduł powiadomień (Faza 10).
 *
 * Zadania:
 *   - enqueue notyfikacji (SMS/email/in-app) dla zdarzeń związanych z wizytą,
 *   - przetwarzanie kolejki (`processQueue`) — wywoływane przez cron co minutę,
 *   - retry/backoff przy błędach providerów,
 *   - generowanie REMINDER_24H raz dziennie,
 *   - listowanie in-app dla zalogowanego usera + mark-as-read,
 *   - status providerów dla strony ustawień.
 *
 * Reguły wyboru kanału:
 *   - Klient: jeśli ma `email` → enqueue EMAIL i SMS równolegle (decyzja Fazy 10).
 *     Jeśli nie ma email → tylko SMS.
 *   - STAFF_*: zawsze IN_APP. Adresat: pracownik wizyty + wszyscy aktywni
 *     ADMIN/RECEPTION (żeby recepcja wiedziała o nowych rezerwacjach z portalu).
 *
 * Kanał IN_APP nie korzysta z provider'a — zapis do bazy jest "wysłaniem".
 * SMS/EMAIL przechodzą przez `processQueue`, który wywołuje provider'a.
 */

import type { Prisma } from '@prisma/client';
import {
  type Locale,
  LocaleSchema,
  type NotificationChannel,
  NotificationChannelSchema,
  type NotificationItem,
  type NotificationListQuery,
  type NotificationListResponse,
  type NotificationProvidersStatus,
  NotificationStatusSchema,
  type NotificationType,
  NotificationTypeSchema,
} from '@crm/shared';
import { env } from '../../config/env.js';
import { getEmailProvider } from '../../infra/email/index.js';
import { logger } from '../../infra/logger.js';
import { prisma } from '../../infra/prisma.js';
import { getSmsProvider } from '../../infra/sms/index.js';
import { audit } from '../../utils/audit.js';
import { ForbiddenError, NotFoundError } from '../../utils/errors.js';
import { renderTemplate, type TemplateContext } from './templates.js';

// ---------------------------------------------------------------------
// Konstanty kolejki
// ---------------------------------------------------------------------

/** Maksymalnie 3 próby wysyłki (sekcja 11 CLAUDE.md). */
const MAX_ATTEMPTS = 3;
/** Backoff w minutach: 1, 5, 30 (potem FAILED). */
const BACKOFF_MINUTES = [1, 5, 30] as const;
/** Limit per uruchomienie cron'a (żeby nie zalać bramki). */
const QUEUE_BATCH_SIZE = 25;

// ---------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------

type AppointmentForNotification = Prisma.AppointmentGetPayload<{
  include: {
    client: true;
    employee: { select: { id: true; firstName: true; lastName: true } };
    services: { include: { service: { select: { name: true } } }; orderBy: { order: 'asc' } };
  };
}>;

const TZ = 'Europe/Warsaw';

function formatDate(d: Date, locale: Locale): string {
  // 12.05.2026 — zarówno PL jak EN; jeśli klient EN preferuje "12 May 2026",
  // przełączymy w przyszłości. Na MVP jednolity numeryczny format jest
  // jednoznaczny (brak ambiguity miesiąc/dzień).
  return new Intl.DateTimeFormat(locale === 'EN' ? 'en-GB' : 'pl-PL', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: TZ,
  }).format(d);
}

function formatTime(d: Date): string {
  return new Intl.DateTimeFormat('pl-PL', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: TZ,
  }).format(d);
}

function buildContext(
  apt: AppointmentForNotification,
  locale: Locale,
): TemplateContext {
  const url = apt.cancelToken
    ? `${env.PUBLIC_BOOKING_BASE_URL}/rezerwacja/anuluj/${apt.cancelToken}`
    : undefined;
  const services = apt.services
    .slice()
    .sort((a, b) => a.order - b.order);
  const servicesShort = services.map((s) => s.service.name).join(', ');
  const servicesList = services
    .map(
      (s) => `- ${s.service.name} (${s.durationMinutes} min, ${s.price.toFixed(2)} PLN)`,
    )
    .join('\n');
  const salonName = locale === 'EN' ? env.SALON_NAME_EN : env.SALON_NAME;
  return {
    clientFirstName: apt.client.firstName,
    date: formatDate(apt.startAt, locale),
    time: formatTime(apt.startAt),
    employeeName: `${apt.employee.firstName} ${apt.employee.lastName}`,
    servicesShort,
    servicesList,
    totalPrice: apt.totalPrice.toFixed(2),
    totalDuration: apt.totalDuration,
    url,
    salonName,
    salonPhone: env.SALON_PHONE || undefined,
  };
}

// ---------------------------------------------------------------------
// Enqueue per zdarzenie
// ---------------------------------------------------------------------

/**
 * Po utworzeniu wizyty (przez staff lub portal). Wysyła klientowi
 * BOOKING_CONFIRMATION (SMS + email równolegle, jeśli email jest), a do staffu
 * STAFF_NEW_BOOKING (in-app dla pracownika wizyty + wszystkich aktywnych
 * ADMIN/RECEPTION).
 *
 * `staffOnly=true` — tryb dla wizyt utworzonych przez staffa, gdy nie chcemy
 * dublować SMS-em. **Decyzja Fazy 10: ZAWSZE wysyłamy potwierdzenie do klienta**
 * (klient ma być uprzedzony, że ma rezerwację, niezależnie od kanału, którym
 * trafiła do CRM-u).
 */
export async function enqueueBookingCreated(args: {
  appointmentId: number;
  source: 'PUBLIC' | 'STAFF';
}): Promise<void> {
  const apt = await loadAppointment(args.appointmentId);
  if (!apt) return;

  const locale = LocaleSchema.parse(apt.client.locale ?? 'PL');
  const ctx = buildContext(apt, locale);

  // Klient: SMS + email (jeśli email)
  await enqueueClientChannels({
    appointment: apt,
    type: 'BOOKING_CONFIRMATION',
    locale,
    ctx,
  });

  // Staff: in-app
  await enqueueStaffInApp({
    appointment: apt,
    type: 'STAFF_NEW_BOOKING',
    ctx,
  });
}

export async function enqueueAppointmentCancelled(args: {
  appointmentId: number;
  source: 'PUBLIC' | 'STAFF';
}): Promise<void> {
  const apt = await loadAppointment(args.appointmentId);
  if (!apt) return;

  const locale = LocaleSchema.parse(apt.client.locale ?? 'PL');
  const ctx = buildContext(apt, locale);

  await enqueueClientChannels({
    appointment: apt,
    type: 'CANCELLATION',
    locale,
    ctx,
  });

  // Staff in-app — tylko gdy klient anulował z portalu (decyzja Fazy 10).
  // Jeśli staff sam anulował z panelu, sam wie — nie szumimy w dzwoneczku.
  if (args.source === 'PUBLIC') {
    await enqueueStaffInApp({
      appointment: apt,
      type: 'STAFF_CANCELLATION',
      ctx,
    });
  }
}

export async function enqueueAppointmentRescheduled(args: {
  appointmentId: number;
  source: 'PUBLIC' | 'STAFF';
}): Promise<void> {
  const apt = await loadAppointment(args.appointmentId);
  if (!apt) return;

  const locale = LocaleSchema.parse(apt.client.locale ?? 'PL');
  const ctx = buildContext(apt, locale);

  await enqueueClientChannels({
    appointment: apt,
    type: 'RESCHEDULED',
    locale,
    ctx,
  });

  if (args.source === 'PUBLIC') {
    await enqueueStaffInApp({
      appointment: apt,
      type: 'STAFF_RESCHEDULED',
      ctx,
    });
  }
}

async function enqueueClientChannels(args: {
  appointment: AppointmentForNotification;
  type: NotificationType;
  locale: Locale;
  ctx: TemplateContext;
}): Promise<void> {
  const { appointment: apt, type, locale, ctx } = args;
  if (apt.client.anonymizedAt) {
    logger.warn(
      { appointmentId: apt.id, type },
      'enqueueClientChannels skipped — client anonymized',
    );
    return;
  }

  const rendered = renderTemplate(type, locale, ctx);

  // SMS — zawsze (klient zostawił numer telefonu).
  await prisma.notification.create({
    data: {
      userId: null,
      appointmentId: apt.id,
      channel: 'SMS',
      type,
      status: 'PENDING',
      payload: JSON.stringify({
        to: apt.client.phone,
        text: rendered.smsText,
        locale,
        meta: { clientId: apt.client.id, appointmentId: apt.id },
      }),
    },
  });

  // Email — jeśli klient go zostawił.
  if (apt.client.email) {
    await prisma.notification.create({
      data: {
        userId: null,
        appointmentId: apt.id,
        channel: 'EMAIL',
        type,
        status: 'PENDING',
        payload: JSON.stringify({
          to: apt.client.email,
          subject: rendered.emailSubject,
          text: rendered.emailText,
          html: rendered.emailHtml,
          locale,
          meta: { clientId: apt.client.id, appointmentId: apt.id },
        }),
      },
    });
  }
}

async function enqueueStaffInApp(args: {
  appointment: AppointmentForNotification;
  type: 'STAFF_NEW_BOOKING' | 'STAFF_CANCELLATION' | 'STAFF_RESCHEDULED';
  ctx: TemplateContext;
}): Promise<void> {
  const { appointment: apt, type, ctx } = args;
  // Adresaci: pracownik wizyty + wszyscy aktywni ADMIN/RECEPTION.
  const recipients = await prisma.user.findMany({
    where: {
      active: true,
      OR: [
        { id: apt.employeeId },
        { role: { in: ['ADMIN', 'RECEPTION'] } },
      ],
    },
    select: { id: true },
  });
  const uniqueIds = [...new Set(recipients.map((r) => r.id))];
  // STAFF_* zawsze PL (panel wewnętrzny).
  const rendered = renderTemplate(type, 'PL', ctx);

  await prisma.notification.createMany({
    data: uniqueIds.map((userId) => ({
      userId,
      appointmentId: apt.id,
      channel: 'IN_APP',
      type,
      // IN_APP od razu "wysłany" (jest w bazie — kolejka go pominie).
      status: 'SENT',
      sentAt: new Date(),
      payload: JSON.stringify({
        title: rendered.inAppTitle,
        body: rendered.inAppBody,
        meta: { appointmentId: apt.id },
      }),
    })),
  });
}

async function loadAppointment(id: number): Promise<AppointmentForNotification | null> {
  return prisma.appointment.findUnique({
    where: { id },
    include: {
      client: true,
      employee: { select: { id: true, firstName: true, lastName: true } },
      services: {
        include: { service: { select: { name: true } } },
        orderBy: { order: 'asc' },
      },
    },
  });
}

// ---------------------------------------------------------------------
// Cron: REMINDER_24H
// ---------------------------------------------------------------------

/**
 * Generuje REMINDER_24H dla wizyt, które startują w przedziale
 * [reminderTargetStart, reminderTargetEnd] — domyślnie "jutro między 00:00 a 23:59".
 *
 * Zabezpieczenie przed duplikatem: sprawdzamy czy dla tej wizyty już
 * istnieje notyfikacja typu REMINDER_24H (jakimkolwiek statusie). Jeśli
 * tak — pomijamy. To pozwala bezpiecznie ponowić cron'a tego samego dnia.
 */
export async function generateReminders(now: Date = new Date()): Promise<{ created: number }> {
  // Jutro 00:00 lokalnie i 23:59:59.999 lokalnie. Strefa czasowa procesu
  // = Europe/Warsaw (env.TZ + globalny TZ kontenera).
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const startOfTomorrow = new Date(tomorrow);
  startOfTomorrow.setHours(0, 0, 0, 0);
  const endOfTomorrow = new Date(tomorrow);
  endOfTomorrow.setHours(23, 59, 59, 999);

  const appointments = await prisma.appointment.findMany({
    where: {
      startAt: { gte: startOfTomorrow, lte: endOfTomorrow },
      status: { in: ['BOOKED', 'CONFIRMED'] },
    },
    include: {
      client: true,
      employee: { select: { id: true, firstName: true, lastName: true } },
      services: {
        include: { service: { select: { name: true } } },
        orderBy: { order: 'asc' },
      },
    },
  });

  let created = 0;
  for (const apt of appointments) {
    if (apt.client.anonymizedAt) continue;

    const existing = await prisma.notification.count({
      where: {
        appointmentId: apt.id,
        type: 'REMINDER_24H',
      },
    });
    if (existing > 0) continue;

    const locale = LocaleSchema.parse(apt.client.locale ?? 'PL');
    const ctx = buildContext(apt, locale);
    await enqueueClientChannels({
      appointment: apt,
      type: 'REMINDER_24H',
      locale,
      ctx,
    });
    created += 1;
  }

  if (created > 0) {
    logger.info({ created }, '[notifications] reminders generated');
  }
  return { created };
}

// ---------------------------------------------------------------------
// Kolejka — przetwarzanie PENDING SMS/EMAIL
// ---------------------------------------------------------------------

/**
 * Przetwarza pending notyfikacje SMS/EMAIL. Każdą próbuje wysłać przez
 * provider'a; w razie sukcesu → SENT, w razie porażki → inkrementacja
 * `attempts` i odkładanie `nextAttemptAt` o eksponencjalny backoff,
 * aż do FAILED po przekroczeniu MAX_ATTEMPTS.
 */
export async function processQueue(now: Date = new Date()): Promise<{
  processed: number;
  sent: number;
  failed: number;
  retry: number;
}> {
  const pending = await prisma.notification.findMany({
    where: {
      status: 'PENDING',
      channel: { in: ['SMS', 'EMAIL'] },
      OR: [
        { nextAttemptAt: null },
        { nextAttemptAt: { lte: now } },
      ],
    },
    orderBy: { createdAt: 'asc' },
    take: QUEUE_BATCH_SIZE,
  });

  let sent = 0;
  let failed = 0;
  let retry = 0;

  for (const n of pending) {
    let payload: { to: string; text?: string; subject?: string; html?: string } | null = null;
    try {
      payload = JSON.parse(n.payload);
    } catch {
      // Niespodziewany payload — natychmiast FAILED, bez retry.
      await prisma.notification.update({
        where: { id: n.id },
        data: {
          status: 'FAILED',
          errorMessage: 'Invalid JSON payload',
          attempts: { increment: 1 },
        },
      });
      failed += 1;
      continue;
    }

    try {
      if (n.channel === 'SMS') {
        if (!payload?.to || !payload.text) throw new Error('Missing to/text');
        await getSmsProvider().send(payload.to, payload.text);
      } else if (n.channel === 'EMAIL') {
        if (!payload?.to || !payload.subject || !payload.text) {
          throw new Error('Missing to/subject/text');
        }
        await getEmailProvider().send({
          to: payload.to,
          subject: payload.subject,
          text: payload.text,
          html: payload.html,
        });
      }
      await prisma.notification.update({
        where: { id: n.id },
        data: {
          status: 'SENT',
          sentAt: new Date(),
          attempts: { increment: 1 },
          errorMessage: null,
        },
      });
      sent += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const nextAttempts = n.attempts + 1;
      if (nextAttempts >= MAX_ATTEMPTS) {
        await prisma.notification.update({
          where: { id: n.id },
          data: {
            status: 'FAILED',
            errorMessage: message,
            attempts: nextAttempts,
          },
        });
        failed += 1;
      } else {
        const minutes = BACKOFF_MINUTES[nextAttempts - 1] ?? 30;
        const next = new Date(now.getTime() + minutes * 60_000);
        await prisma.notification.update({
          where: { id: n.id },
          data: {
            errorMessage: message,
            attempts: nextAttempts,
            nextAttemptAt: next,
          },
        });
        retry += 1;
        logger.warn(
          { notificationId: n.id, attempts: nextAttempts, nextAttemptAt: next, err: message },
          '[notifications] retry scheduled',
        );
      }
    }
  }

  return { processed: pending.length, sent, failed, retry };
}

// ---------------------------------------------------------------------
// In-app: lista + mark-as-read
// ---------------------------------------------------------------------

export async function listInApp(
  viewerId: number,
  query: NotificationListQuery,
): Promise<NotificationListResponse> {
  const where: Prisma.NotificationWhereInput = {
    userId: viewerId,
    channel: 'IN_APP',
  };
  if (query.unreadOnly === 'true') where.read = false;

  const rows = await prisma.notification.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: query.limit,
  });

  const unreadCount = await prisma.notification.count({
    where: { userId: viewerId, channel: 'IN_APP', read: false },
  });

  return {
    items: rows.map(toItem),
    unreadCount,
  };
}

export async function markAsRead(viewerId: number, id: number): Promise<NotificationItem> {
  const n = await prisma.notification.findUnique({ where: { id } });
  if (!n) throw new NotFoundError('Powiadomienie nie istnieje.');
  if (n.userId !== viewerId) {
    throw new ForbiddenError('Nie możesz oznaczyć cudzego powiadomienia.');
  }
  if (n.channel !== 'IN_APP') {
    throw new ForbiddenError('Można oznaczać tylko powiadomienia in-app.');
  }
  if (n.read) return toItem(n);

  const updated = await prisma.notification.update({
    where: { id },
    data: { read: true, readAt: new Date() },
  });
  return toItem(updated);
}

export async function markAllAsRead(viewerId: number): Promise<{ updated: number }> {
  const result = await prisma.notification.updateMany({
    where: { userId: viewerId, channel: 'IN_APP', read: false },
    data: { read: true, readAt: new Date() },
  });
  return { updated: result.count };
}

function toItem(
  n: Prisma.NotificationGetPayload<Record<string, never>>,
): NotificationItem {
  let title = '';
  let body = '';
  try {
    const parsed = JSON.parse(n.payload);
    title = typeof parsed?.title === 'string' ? parsed.title : '';
    body = typeof parsed?.body === 'string' ? parsed.body : '';
  } catch {
    // ignore — title/body zostaną puste
  }
  return {
    id: n.id,
    channel: NotificationChannelSchema.parse(n.channel),
    type: NotificationTypeSchema.parse(n.type),
    status: NotificationStatusSchema.parse(n.status),
    title,
    body,
    read: n.read,
    readAt: n.readAt ? n.readAt.toISOString() : null,
    appointmentId: n.appointmentId,
    createdAt: n.createdAt.toISOString(),
    sentAt: n.sentAt ? n.sentAt.toISOString() : null,
  };
}

// ---------------------------------------------------------------------
// Status providerów (ADMIN-only)
// ---------------------------------------------------------------------

export function getProvidersStatus(): NotificationProvidersStatus {
  const sms = getSmsProvider();
  const email = getEmailProvider();

  return {
    sms: {
      provider: sms.name,
      active: sms.active,
      pricingNotePl:
        'Wysyłka SMS jest płatna. Po doładowaniu konta SMSAPI od 49 PLN — koszt ~0,17 PLN za jeden SMS.',
      pricingNoteEn:
        'SMS sending is paid. With SMSAPI top-up from PLN 49 — approx. PLN 0.17 per SMS.',
      activationNotePl:
        'System SMS jest gotowy, ale wymaga aktywacji: konfiguracji konta SMSAPI lub własnej bramki GSM. Do tego czasu wiadomości są zapisywane w logach (tryb mock) — koszty nie są naliczane.',
      activationNoteEn:
        'SMS system is implemented but requires activation: configuring an SMSAPI account or your own GSM gateway. Until then, messages are written to logs only (mock mode) — no charges are incurred.',
    },
    email: {
      provider: email.name,
      active: email.active,
      fromAddress: email.fromAddress,
    },
  };
}

// ---------------------------------------------------------------------
// Pomocniczo: typ helpera audytu (jeszcze nie używany — dla przyszłości)
// ---------------------------------------------------------------------

export async function auditNotification(args: {
  type: NotificationType;
  channel: NotificationChannel;
  appointmentId: number;
  status: 'enqueued';
}): Promise<void> {
  await audit({
    userId: null,
    action: `notification.${args.type.toLowerCase()}.${args.status}`,
    entity: 'Notification',
    entityId: String(args.appointmentId),
    metadata: { channel: args.channel },
  });
}
