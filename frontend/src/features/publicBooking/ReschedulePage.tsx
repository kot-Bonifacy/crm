import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams, Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PublicAvailabilityResponse } from '@crm/shared';
import { PublicLayout } from './PublicLayout';
import {
  fetchAvailability,
  fetchBookingByToken,
  publicErrorMessage,
  rescheduleByToken,
} from './api';

function todayISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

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

export function ReschedulePage() {
  const { t, i18n } = useTranslation();
  const params = useParams<{ token: string }>();
  const token = params.token ?? '';
  const qc = useQueryClient();

  const [date, setDate] = useState<string>(todayISO());
  const [done, setDone] = useState(false);

  const booking = useQuery({
    queryKey: ['public', 'booking', token],
    queryFn: () => fetchBookingByToken(token),
    enabled: token.length > 0,
    retry: false,
  });

  const serviceIds = booking.data?.services.map((s) => s.id) ?? [];
  const employeeId = booking.data?.employee.id;

  const availability = useQuery<PublicAvailabilityResponse>({
    queryKey: ['public', 'availability-for-reschedule', token, date],
    queryFn: () =>
      fetchAvailability({
        // Reschedule trzyma usługi i pracownika — jednak `availability`
        // jest po stronie BE liczone od bazowych durations w Service.
        // To szacunkowe sloty; finalna walidacja przy POST /reschedule.
        serviceIds: booking.data!.services.map((s) => s.id),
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

        <div className="rounded-lg bg-white p-4 ring-1 ring-zinc-200">
          <label className="block text-sm font-medium text-zinc-700">
            {t('publicBooking.slot.datePicker')}
          </label>
          <input
            type="date"
            value={date}
            min={todayISO()}
            onChange={(e) => setDate(e.target.value)}
            className="mt-1 rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-500"
          />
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
