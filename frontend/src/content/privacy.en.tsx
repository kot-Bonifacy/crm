import type { ReactNode } from 'react';

// Privacy policy content (EN). GDPR-compliant template with placeholders in
// square brackets — the salon owner fills in real values before deployment.
//
// Placeholders to replace:
//   [SALON_NAME]            e.g. "Tatanga Beauty Studio"
//   [SALON_ADDRESS]         e.g. "1 Flower Street, 00-000 Warsaw"
//   [TAX_ID]                e.g. "PL1234567890"
//   [CONTACT_EMAIL]         e.g. "contact@tatanga.eu"
//   [PHONE_NUMBER]          e.g. "+48 500 600 700"
//   [LAST_UPDATED]          e.g. "May 9, 2026"

export function PrivacyContentEn(): ReactNode {
  return (
    <article className="space-y-6 text-sm leading-relaxed text-zinc-800">
      <header className="space-y-1">
        <h1 className="text-3xl font-semibold text-zinc-900">Privacy policy</h1>
        <p className="text-zinc-500">
          Last updated: <strong>[LAST_UPDATED]</strong>
        </p>
      </header>

      <section>
        <p>
          <strong>[SALON_NAME]</strong> (the „Salon") respects the privacy of its clients and
          processes personal data in accordance with Regulation (EU) 2016/679 of the European
          Parliament and of the Council of 27 April 2016 (GDPR) and Polish data protection law.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-zinc-900">1. Data controller</h2>
        <p>
          The controller of your personal data is <strong>[SALON_NAME]</strong>, located at{' '}
          <strong>[SALON_ADDRESS]</strong>, tax ID: <strong>[TAX_ID]</strong>.
        </p>
        <p>
          For data protection matters please contact us at <strong>[CONTACT_EMAIL]</strong> or
          by phone at <strong>[PHONE_NUMBER]</strong>.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-zinc-900">2. Purposes and legal basis</h2>
        <p>We process your personal data (first name, last name, phone, optional email) in order to:</p>
        <ul className="list-disc space-y-1 pl-6">
          <li>
            <strong>Handle bookings and deliver the service</strong> — Art. 6(1)(b) GDPR
            (contract).
          </li>
          <li>
            <strong>Send appointment confirmations and reminders</strong> via SMS / email —
            Art. 6(1)(b) GDPR.
          </li>
          <li>
            <strong>Marketing communication</strong> (offers, promotions) — only with separate
            consent, Art. 6(1)(a) GDPR.
          </li>
          <li>
            <strong>Comply with legal obligations</strong> (e.g. accounting) — Art. 6(1)(c) GDPR.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-zinc-900">3. Retention period</h2>
        <ul className="list-disc space-y-1 pl-6">
          <li>
            Appointment records — for the period required by law (accounting): typically{' '}
            <strong>5 years</strong> from the end of the financial year.
          </li>
          <li>Marketing data — until the consent is withdrawn.</li>
          <li>
            Contact data — until you exercise your right to be forgotten (Art. 17 GDPR). After
            anonymization, appointment records remain in the system without personal data.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-zinc-900">4. Your rights</h2>
        <p>You have the following rights:</p>
        <ul className="list-disc space-y-1 pl-6">
          <li>
            <strong>Right of access</strong> (Art. 15 GDPR) — we will provide a copy of the
            data we hold.
          </li>
          <li>
            <strong>Right to rectification</strong> (Art. 16 GDPR) — we will correct inaccurate
            or incomplete data.
          </li>
          <li>
            <strong>Right to erasure — „right to be forgotten"</strong> (Art. 17 GDPR). We
            anonymize your personal data; appointment records remain for accounting purposes
            but are stripped of identifying information.
          </li>
          <li>
            <strong>Right to restrict processing</strong> (Art. 18 GDPR).
          </li>
          <li>
            <strong>Right to data portability</strong> (Art. 20 GDPR) — we will export your data
            in JSON format.
          </li>
          <li>
            <strong>Right to object</strong> (Art. 21 GDPR).
          </li>
          <li>
            <strong>Right to withdraw consent</strong> at any time (without affecting the
            lawfulness of processing carried out before withdrawal).
          </li>
          <li>
            <strong>Right to lodge a complaint</strong> with the supervisory authority — the
            President of the Office for Personal Data Protection (Stawki 2, 00-193 Warsaw,
            Poland).
          </li>
        </ul>
        <p>
          To exercise any of these rights please contact us at <strong>[CONTACT_EMAIL]</strong>.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-zinc-900">5. Recipients</h2>
        <p>Your data may be shared only with:</p>
        <ul className="list-disc space-y-1 pl-6">
          <li>
            Hosting and CRM maintenance providers (processing data on our behalf).
          </li>
          <li>
            SMS / email gateway providers (when used for confirmations — e.g. SMSAPI, our own
            GSM gateway, an SMTP provider).
          </li>
          <li>
            Our accountant, public authorities and other entities authorized by law.
          </li>
        </ul>
        <p>We do not transfer data outside the European Economic Area.</p>
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-zinc-900">6. Cookies</h2>
        <p>The site uses only strictly necessary cookies:</p>
        <ul className="list-disc space-y-1 pl-6">
          <li>Session cookie for staff sign-in (CRM panel).</li>
          <li>Language preference cookie.</li>
        </ul>
        <p>
          We do not use marketing or analytics cookies. We do not profile visitors.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-zinc-900">7. Security</h2>
        <p>
          We apply appropriate technical and organisational measures to protect your data,
          including: password hashing, role-based access, encrypted HTTPS connections and
          regular backups.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-zinc-900">8. Changes to this policy</h2>
        <p>
          This privacy policy may be updated. The current version is always available at this
          URL. We will notify clients of material changes by email (where provided) or via a
          notice in the salon.
        </p>
      </section>
    </article>
  );
}
