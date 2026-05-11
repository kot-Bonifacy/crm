import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { PrivacyContentEn } from '../../content/privacy.en';
import { PrivacyContentPl } from '../../content/privacy.pl';
import { PublicLayout } from '../publicBooking/PublicLayout';

/**
 * Publiczna strona polityki prywatności (Faza 11). Treść trzymana w
 * `frontend/src/content/privacy.{pl,en}.tsx` jako szablon RODO z
 * placeholderami w nawiasach kwadratowych — salon uzupełnia przed wdrożeniem.
 *
 * Strona jest publiczna (bez auth), reużywa PublicLayout (stopka z linkiem
 * powrotnym do rezerwacji).
 */
export function PrivacyPage(): ReactNode {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'pl';

  return (
    <PublicLayout>
      <div className="mb-6">
        <Link to="/rezerwacja" className="text-sm text-brand-700 hover:text-brand-800">
          ← {t('privacy.backToBooking')}
        </Link>
      </div>
      <div className="rounded-xl bg-white p-6 shadow-sm ring-1 ring-zinc-200 sm:p-8">
        {lang === 'en' ? <PrivacyContentEn /> : <PrivacyContentPl />}
      </div>
    </PublicLayout>
  );
}
