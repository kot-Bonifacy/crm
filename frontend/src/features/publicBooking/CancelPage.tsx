import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams, Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PublicLayout } from './PublicLayout';
import { cancelByToken, fetchBookingByToken, publicErrorMessage } from './api';

function formatDateTime(iso: string, locale: string): string {
  return new Date(iso).toLocaleString(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function CancelPage() {
  const { t, i18n } = useTranslation();
  const params = useParams<{ token: string }>();
  const token = params.token ?? '';
  const qc = useQueryClient();
  const [done, setDone] = useState(false);

  const { data, isLoading, error } = useQuery({
    queryKey: ['public', 'booking', token],
    queryFn: () => fetchBookingByToken(token),
    enabled: token.length > 0 && !done,
    retry: false,
  });

  const mutation = useMutation({
    mutationFn: () => cancelByToken(token),
    onSuccess: () => {
      qc.removeQueries({ queryKey: ['public', 'booking', token] });
      setDone(true);
    },
  });

  if (done) {
    return (
      <PublicLayout>
        <div className="rounded-lg bg-emerald-50 p-6 ring-1 ring-emerald-300">
          <h1 className="text-2xl font-semibold text-emerald-900">
            {t('publicBooking.cancel.successTitle')}
          </h1>
          <p className="mt-1 text-sm text-emerald-800">
            {t('publicBooking.cancel.successSubtitle')}
          </p>
          <div className="mt-4">
            <Link
              to="/rezerwacja"
              className="inline-flex rounded-md bg-white px-3 py-2 text-sm text-brand-700 ring-1 ring-brand-300 hover:bg-brand-50"
            >
              {t('publicBooking.publicLink')}
            </Link>
          </div>
        </div>
      </PublicLayout>
    );
  }

  if (isLoading) {
    return (
      <PublicLayout>
        <p>{t('publicBooking.loading')}</p>
      </PublicLayout>
    );
  }

  if (error || !data) {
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
            {t('publicBooking.cancel.title')}
          </h1>
          <p className="text-sm text-zinc-500">{t('publicBooking.cancel.subtitle')}</p>
        </header>

        <dl className="space-y-2 rounded-lg bg-white p-4 ring-1 ring-zinc-200">
          <div className="flex justify-between gap-3">
            <dt className="text-sm text-zinc-500">{t('publicBooking.success.when')}</dt>
            <dd className="text-sm font-medium text-zinc-900">
              {formatDateTime(data.startAt, i18n.language)}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-sm text-zinc-500">{t('publicBooking.success.who')}</dt>
            <dd className="text-sm font-medium text-zinc-900">
              {data.employee.firstName} {data.employee.lastName}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-zinc-500">{t('publicBooking.success.what')}</dt>
            <dd className="mt-1">
              <ul className="space-y-1 text-sm text-zinc-800">
                {data.services.map((s) => (
                  <li key={s.id}>· {s.name}</li>
                ))}
              </ul>
            </dd>
          </div>
        </dl>

        {mutation.isError ? (
          <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-red-200">
            {publicErrorMessage(mutation.error, t('publicBooking.errorGeneric'))}
          </p>
        ) : null}

        <div className="flex flex-wrap justify-end gap-2">
          <Link
            to="/rezerwacja"
            className="rounded-lg bg-white px-4 py-2 text-sm text-zinc-700 ring-1 ring-zinc-300 transition hover:bg-zinc-50"
          >
            {t('publicBooking.cancel.back')}
          </Link>
          <button
            type="button"
            disabled={mutation.isPending}
            onClick={() => mutation.mutate()}
            className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-zinc-400"
          >
            {mutation.isPending ? t('publicBooking.submitting') : t('publicBooking.cancel.confirm')}
          </button>
        </div>
      </section>
    </PublicLayout>
  );
}
