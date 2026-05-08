import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { LangSwitcher } from '../../components/LangSwitcher';

export function PublicLayout({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="min-h-full bg-gradient-to-br from-brand-50 via-zinc-50 to-zinc-100">
      <header className="border-b border-zinc-200 bg-white/80 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3 sm:px-6">
          <Link to="/rezerwacja" className="flex flex-col leading-tight">
            <span className="text-base font-semibold text-zinc-900">
              {t('publicBooking.header')}
            </span>
            <span className="text-xs text-zinc-500">{t('publicBooking.subtitle')}</span>
          </Link>
          <div className="flex items-center gap-3">
            <Link
              to="/login"
              className="hidden text-xs text-zinc-500 hover:text-brand-700 sm:inline"
            >
              {t('publicBooking.loginLink')} →
            </Link>
            <LangSwitcher />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-6 sm:px-6 sm:py-10">{children}</main>
    </div>
  );
}
