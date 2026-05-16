import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams, Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DayPicker } from 'react-day-picker';
import { enUS, pl } from 'date-fns/locale';
import 'react-day-picker/style.css';
import type { PublicAvailabilityResponse } from '@crm/shared';
import { PublicLayout } from './PublicLayout';
import {
  fetchAvailability,
  fetchBookingByToken,
  publicErrorMessage,
  rescheduleByToken,
} from './api';

function toLocalISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function todayISO(): string {
  return toLocalISODate(new Date());
}

function parseLocalDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map((n) => Number.parseInt(n, 10));
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

/** Horyzont rezerwacji (sekcja 16 CLAUDE.md — default 60 dni). */
const MAX_BOOKING_HORIZON_DAYS = 60;

function formatDateTime(iso: string, locale: string): string {
  return new Date(iso).toLocaleString(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatTime(iso: string, locale: string): string {
  return new Date(iso).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDateLong(isoDate: string, locale: string): string {
  // isoDate to "YYYY-MM-DD"; renderujemy w lokalnej strefie czasu (bez UTC shift).
  const [y, m, d] = isoDate.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(y, (m ?? 1) - 1, d ?? 1);
  return dt.toLocaleDateString(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function ReschedulePage() {
  const { t, i18n } = useTranslation();
  const params = useParams<{ token: string }>();
  const token = params.token ?? '';
  const qc = useQueryClient();

  const [date, setDate] = useState<string>(todayISO());
  const [done, setDone] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  // Klik poza popoverem zamyka kalendarz; Escape też.
  useEffect(() => {
    if (!pickerOpen) return;
    function onPointerDown(ev: PointerEvent) {
      if (!popoverRef.current) return;
      if (!popoverRef.current.contains(ev.target as Node)) {
        setPickerOpen(false);
      }
    }
    function onKey(ev: KeyboardEvent) {
      if (ev.key === 'Escape') setPickerOpen(false);
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [pickerOpen]);

  const todayLocal = parseLocalDate(todayISO());
  const horizonEnd = new Date(todayLocal);
  horizonEnd.setDate(horizonEnd.getDate() + MAX_BOOKING_HORIZON_DAYS);
  const dpLocale = i18n.language.startsWith('pl') ? pl : enUS;

  const booking = useQuery({
    queryKey: ['public', 'booking', token],
    queryFn: () => fetchBookingByToken(token),
    enabled: token.length > 0,
    retry: false,
  });

  const serviceIds = booking.data?.services.map((s) => s.serviceId) ?? [];
  const employeeId = booking.data?.employee.id;

  const availability = useQuery<PublicAvailabilityResponse>({
    queryKey: ['public', 'availability-for-reschedule', token, date],
    queryFn: () =>
      fetchAvailability({
        // Reschedule trzyma usługi i pracownika — jednak `availability`
        // jest po stronie BE liczone od bazowych durations w Service.
        // To szacunkowe sloty; finalna walidacja przy POST /reschedule.
        serviceIds: booking.data!.services.map((s) => s.serviceId),
        employeeId: booking.data!.employee.id,
        date,
      }),
    enabled: !!booking.data && date.length === 10 && serviceIds.length > 0 && !!employeeId,
  });

  const mutation = useMutation({
    mutationFn: (startAt: string) => rescheduleByToken(token, { startAt }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['public', 'booking', token] });
      setDone(true);
    },
  });

  if (done) {
    return (
      <PublicLayout>
        <div className="rounded-lg bg-emerald-50 p-6 ring-1 ring-emerald-300">
          <h1 className="text-2xl font-semibold text-emerald-900">
            {t('publicBooking.reschedule.successTitle')}
          </h1>
          <p className="mt-1 text-sm text-emerald-800">
            {t('publicBooking.reschedule.successSubtitle')}
          </p>
          <div className="mt-4">
            <Link
              to={`/rezerwacja/anuluj/${token}`}
              className="inline-flex rounded-md bg-white px-3 py-2 text-sm text-zinc-700 ring-1 ring-zinc-300 hover:bg-zinc-50"
            >
              {t('publicBooking.success.linkCancel')}
            </Link>
          </div>
        </div>
      </PublicLayout>
    );
  }

  if (booking.isLoading) {
    return (
      <PublicLayout>
        <p>{t('publicBooking.loading')}</p>
      </PublicLayout>
    );
  }

  if (booking.error || !booking.data) {
    return (
      <PublicLayout>
        <div className="rounded-lg bg-zinc-50 p-6 ring-1 ring-zinc-200">
          <h1 className="text-2xl font-semibold text-zinc-900">
            {t('publicBooking.cancel.alreadyTitle')}
          </h1>
          <p className="mt-1 text-sm text-zinc-600">
            {t('publicBooking.cancel.alreadySubtitle')}
          </p>
        </div>
      </PublicLayout>
    );
  }

  return (
    <PublicLayout>
      <section className="space-y-4">
        <header>
          <h1 className="text-2xl font-semibold text-zinc-900">
            {t('publicBooking.reschedule.title')}
          </h1>
          <p className="text-sm text-zinc-500">{t('publicBooking.reschedule.subtitle')}</p>
        </header>

        <div className="rounded-lg bg-brand-50 p-4 ring-1 ring-brand-200">
          <p className="text-xs uppercase tracking-wide text-brand-700">
            {t('publicBooking.reschedule.currentLabel')}
          </p>
          <p className="mt-1 text-sm font-medium text-brand-900">
            {formatDateTime(booking.data.startAt, i18n.language)} ·{' '}
            {booking.data.employee.firstName} {booking.data.employee.lastName}
          </p>
        </div>

        <div ref={popoverRef} className="relative">
          <button
            type="button"
            onClick={() => setPickerOpen((v) => !v)}
            aria-haspopup="dialog"
            aria-expanded={pickerOpen}
            className="group relative flex w-full items-center justify-between gap-4 rounded-lg bg-white p-6 text-left ring-1 ring-zinc-200 transition hover:bg-brand-50 hover:ring-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            <div>
              <span className="block text-xs font-medium uppercase tracking-wide text-zinc-500">
                {t('publicBooking.slot.datePicker')}
              </span>
              <span className="mt-1 block text-xl font-semibold text-zinc-900 first-letter:uppercase lg:text-2xl">
                {formatDateLong(date, i18n.language)}
              </span>
            </div>
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              className="h-7 w-7 shrink-0 text-zinc-400 transition group-hover:text-brand-500 lg:h-8 lg:w-8"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M6.75 3v2.25M17.25 3v2.25M3.75 8.25h16.5M4.5 6h15a.75.75 0 0 1 .75.75v12a1.5 1.5 0 0 1-1.5 1.5h-13.5a1.5 1.5 0 0 1-1.5-1.5v-12A.75.75 0 0 1 4.5 6Z"
              />
            </svg>
          </button>

          {pickerOpen ? (
            <div
              role="dialog"
              aria-label={t('publicBooking.slot.datePicker') ?? ''}
              className="absolute left-1/2 z-30 mt-2 w-max -translate-x-1/2 rounded-xl bg-white p-3 shadow-xl ring-1 ring-zinc-200 lg:p-4"
            >
              <DayPicker
                className="rdp-large"
                mode="single"
                selected={parseLocalDate(date)}
                month={parseLocalDate(date)}
                onSelect={(d) => {
                  if (!d) return;
                  setDate(toLocalISODate(d));
                  setPickerOpen(false);
                }}
                disabled={[{ before: todayLocal }, { after: horizonEnd }]}
                locale={dpLocale}
                showOutsideDays
                weekStartsOn={1}
                fixedWeeks
              />
            </div>
          ) : null}
        </div>

        {availability.isLoading ? <p>{t('publicBooking.loading')}</p> : null}
        {availability.error ? (
          <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-red-200">
            {publicErrorMessage(availability.error, '')}
          </p>
        ) : null}

        {availability.data && availability.data.slots.length === 0 ? (
          <p className="rounded-lg bg-white p-4 text-zinc-500 ring-1 ring-zinc-200">
            {t('publicBooking.slot.noSlots')}
          </p>
        ) : null}

        {availability.data && availability.data.slots.length > 0 ? (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
            {availability.data.slots.map((s) => (
              <button
                key={s.startAt}
                type="button"
                disabled={mutation.isPending}
                onClick={() => mutation.mutate(s.startAt)}
                className="rounded-md bg-white px-3 py-2 text-sm font-medium text-zinc-800 ring-1 ring-zinc-200 transition hover:border-brand-500 hover:ring-brand-400 disabled:opacity-50"
              >
                {formatTime(s.startAt, i18n.language)}
              </button>
            ))}
          </div>
        ) : null}

        {mutation.isError ? (
          <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-red-200">
            {publicErrorMessage(mutation.error, t('publicBooking.errorGeneric'))}
          </p>
        ) : null}

        <div className="flex justify-between">
          <Link
            to="/rezerwacja"
            className="rounded-lg bg-white px-4 py-2 text-sm text-zinc-700 ring-1 ring-zinc-300 transition hover:bg-zinc-50"
          >
            {t('publicBooking.back')}
          </Link>
        </div>
      </section>
    </PublicLayout>
  );
}
