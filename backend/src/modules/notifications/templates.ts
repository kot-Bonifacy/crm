/**
 * Szablony powiadomień (Faza 10). Zwracają sparowany payload:
 *   - SMS: pojedynczy string (ASCII safe — bez polskich znaków,
 *     żeby zmieścić w 1 segmencie GSM-7 = 160 znaków, NIE 70 znaków UCS-2).
 *   - Email: subject + text + (opcjonalnie) HTML.
 *   - In-app: title + body.
 *
 * Język: PL (od 2026-05-17 system jest wyłącznie polskojęzyczny —
 * patrz `memory/project_remove_en.md`).
 *
 * Treść zaakceptowana przez użytkownika 2026-05-09.
 */

import type { NotificationType } from '@crm/shared';

export type TemplateContext = {
  /** Imię klienta — wstawiane do email "Dzień dobry {firstName}". */
  clientFirstName: string;
  /** "12.05.2026" */
  date: string;
  /** "10:30" */
  time: string;
  /** "Anna Nowak" */
  employeeName: string;
  /** "Strzyżenie damskie, Koloryzacja" — komma separated */
  servicesShort: string;
  /** lista usług dla email body, np. "- Strzyżenie damskie (60 min, 120.00 PLN)\n- ..." */
  servicesList?: string;
  /** "150.00" */
  totalPrice?: string;
  totalDuration?: number;
  /** pełen URL strony anuluj/przełóż dla SMS+email (cancelToken w środku). */
  url?: string;
  salonName: string;
  salonPhone?: string;
};

export type RenderedTemplate = {
  smsText: string;
  emailSubject: string;
  emailText: string;
  emailHtml: string;
  inAppTitle: string;
  inAppBody: string;
};

// ---------------------------------------------------------------------
// Pomocnicze
// ---------------------------------------------------------------------

/**
 * Usuwa polskie diakrytyki dla SMS (GSM-7 nie ma ą/ć/ę/ł/ń/ó/ś/ź/ż,
 * unicode dzieli SMS na segmenty 70 znaków = wyższy koszt). Email ma
 * pełny UTF-8, więc nie konwertujemy.
 */
function ascii(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L');
}

function emailSignature(salonName: string): string {
  return `\nPozdrawiamy,\n${salonName}`;
}

function htmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function emailHtmlWrap(title: string, bodyHtml: string, salonName: string): string {
  const safeTitle = htmlEscape(title);
  const safeName = htmlEscape(salonName);
  return `<!doctype html><html><body style="margin:0;padding:0;background:#fdf2f8;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#111;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fdf2f8;padding:24px 0;">
  <tr><td align="center">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.08);">
      <tr><td style="background:#ec4899;color:#fff;padding:18px 24px;font-size:18px;font-weight:600;">${safeName}</td></tr>
      <tr><td style="padding:24px;">
        <h1 style="font-size:18px;margin:0 0 16px;color:#111;">${safeTitle}</h1>
        ${bodyHtml}
      </td></tr>
      <tr><td style="background:#f9fafb;color:#6b7280;padding:14px 24px;font-size:12px;">${safeName}</td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}

// ---------------------------------------------------------------------
// Renderery per typ
// ---------------------------------------------------------------------

function renderBookingConfirmation(ctx: TemplateContext): RenderedTemplate {
  const salon = ascii(ctx.salonName);
  const url = ctx.url ?? '';
  const smsText = `${salon}: potwierdzamy wizyte ${ctx.date} o ${ctx.time}, ${ascii(ctx.employeeName)}.${url ? ` Anuluj/przeloz: ${url}` : ''}`;

  const emailSubject = `Potwierdzenie rezerwacji - ${ctx.salonName}`;
  const lines = [
    `Dzień dobry ${ctx.clientFirstName},`,
    '',
    'potwierdzamy Twoją rezerwację:',
    '',
    `Termin: ${ctx.date} o ${ctx.time}`,
    `Pracownik: ${ctx.employeeName}`,
  ];
  if (ctx.servicesList) lines.push('Usługi:', ctx.servicesList);
  if (ctx.totalPrice) lines.push(`Cena: ${ctx.totalPrice} PLN`);
  if (ctx.totalDuration !== undefined) lines.push(`Czas trwania: ${ctx.totalDuration} min`);
  if (ctx.url) lines.push('', 'Aby anulować lub przełożyć wizytę, kliknij w link:', ctx.url);
  lines.push(emailSignature(ctx.salonName));
  const emailText = lines.join('\n');

  const bodyHtml = `<p>Dzień dobry <strong>${htmlEscape(ctx.clientFirstName)}</strong>,</p>
<p>potwierdzamy Twoją rezerwację:</p>
<table cellpadding="6" cellspacing="0" style="border-collapse:collapse;margin:0 0 12px;">
  <tr><td style="color:#6b7280;">Termin:</td><td><strong>${htmlEscape(ctx.date)} o ${htmlEscape(ctx.time)}</strong></td></tr>
  <tr><td style="color:#6b7280;">Pracownik:</td><td>${htmlEscape(ctx.employeeName)}</td></tr>
${ctx.servicesShort ? `  <tr><td style="color:#6b7280;">Usługi:</td><td>${htmlEscape(ctx.servicesShort)}</td></tr>` : ''}
${ctx.totalPrice ? `  <tr><td style="color:#6b7280;">Cena:</td><td><strong>${htmlEscape(ctx.totalPrice)} PLN</strong></td></tr>` : ''}
</table>
${ctx.url ? `<p>Możesz anulować lub przełożyć wizytę: <a href="${ctx.url}" style="color:#ec4899;">${htmlEscape(ctx.url)}</a></p>` : ''}
<p style="color:#6b7280;font-size:13px;">Do zobaczenia!</p>`;
  const emailHtml = emailHtmlWrap(emailSubject, bodyHtml, ctx.salonName);

  return {
    smsText,
    emailSubject,
    emailText,
    emailHtml,
    inAppTitle: `Nowa rezerwacja potwierdzona`,
    inAppBody: `${ctx.clientFirstName} — ${ctx.date} o ${ctx.time}, ${ctx.employeeName}.`,
  };
}

function renderReminder24h(ctx: TemplateContext): RenderedTemplate {
  const salon = ascii(ctx.salonName);
  const url = ctx.url ?? '';
  const smsText = `${salon}: przypominamy o wizycie jutro o ${ctx.time}, ${ascii(ctx.employeeName)}.${url ? ` Anuluj/przeloz: ${url}` : ''}`;

  const emailSubject = `Przypomnienie o jutrzejszej wizycie - ${ctx.salonName}`;
  const emailText = [
    `Dzień dobry ${ctx.clientFirstName},`,
    '',
    `przypominamy, że jutro (${ctx.date}) o godz. ${ctx.time} masz wizytę u ${ctx.employeeName}.`,
    ctx.servicesShort ? `Zaplanowane usługi: ${ctx.servicesShort}` : '',
    ctx.url ? `\nW razie zmiany planów możesz anulować lub przełożyć wizytę: ${ctx.url}` : '',
    emailSignature(ctx.salonName),
  ].filter(Boolean).join('\n');

  const bodyHtml = `<p>Dzień dobry <strong>${htmlEscape(ctx.clientFirstName)}</strong>,</p>
<p>przypominamy, że jutro (<strong>${htmlEscape(ctx.date)}</strong>) o godz. <strong>${htmlEscape(ctx.time)}</strong> masz wizytę u <strong>${htmlEscape(ctx.employeeName)}</strong>.</p>
${ctx.servicesShort ? `<p>Zaplanowane usługi: ${htmlEscape(ctx.servicesShort)}</p>` : ''}
${ctx.url ? `<p>W razie zmiany planów: <a href="${ctx.url}" style="color:#ec4899;">${htmlEscape(ctx.url)}</a></p>` : ''}`;
  const emailHtml = emailHtmlWrap(emailSubject, bodyHtml, ctx.salonName);

  return {
    smsText,
    emailSubject,
    emailText,
    emailHtml,
    inAppTitle: 'Przypomnienie 24h przed wizytą',
    inAppBody: `${ctx.clientFirstName} — jutro o ${ctx.time}, ${ctx.employeeName}.`,
  };
}

function renderCancellation(ctx: TemplateContext): RenderedTemplate {
  const salon = ascii(ctx.salonName);
  const phoneSuffix = ctx.salonPhone ? ` Pytania: ${ctx.salonPhone}.` : '';
  const smsText = `${salon}: Twoja wizyta ${ctx.date} o ${ctx.time} zostala anulowana. Zapraszamy ponownie!${phoneSuffix}`;

  const emailSubject = `Wizyta anulowana - ${ctx.salonName}`;
  const emailText = [
    `Dzień dobry ${ctx.clientFirstName},`,
    '',
    `Twoja wizyta zaplanowana na ${ctx.date} o godz. ${ctx.time} została anulowana.`,
    'Zapraszamy do ponownej rezerwacji w dogodnym dla Ciebie terminie.',
    ctx.salonPhone ? `\nW razie pytań: ${ctx.salonPhone}` : '',
    emailSignature(ctx.salonName),
  ].filter(Boolean).join('\n');

  const bodyHtml = `<p>Dzień dobry <strong>${htmlEscape(ctx.clientFirstName)}</strong>,</p>
<p>Twoja wizyta zaplanowana na <strong>${htmlEscape(ctx.date)} o godz. ${htmlEscape(ctx.time)}</strong> została anulowana.</p>
<p>Zapraszamy do ponownej rezerwacji w dogodnym dla Ciebie terminie.</p>
${ctx.salonPhone ? `<p style="color:#6b7280;font-size:13px;">W razie pytań: ${htmlEscape(ctx.salonPhone)}</p>` : ''}`;
  const emailHtml = emailHtmlWrap(emailSubject, bodyHtml, ctx.salonName);

  return {
    smsText,
    emailSubject,
    emailText,
    emailHtml,
    inAppTitle: 'Wizyta anulowana',
    inAppBody: `${ctx.clientFirstName} — ${ctx.date} o ${ctx.time}.`,
  };
}

function renderRescheduled(ctx: TemplateContext): RenderedTemplate {
  const salon = ascii(ctx.salonName);
  const url = ctx.url ?? '';
  const smsText = `${salon}: wizyta przelozona na ${ctx.date} o ${ctx.time}, ${ascii(ctx.employeeName)}.${url ? ` Anuluj/przeloz: ${url}` : ''}`;

  const emailSubject = `Wizyta przełożona - ${ctx.salonName}`;
  const emailText = [
    `Dzień dobry ${ctx.clientFirstName},`,
    '',
    `Twoja wizyta została przełożona na nowy termin:`,
    '',
    `Termin: ${ctx.date} o ${ctx.time}`,
    `Pracownik: ${ctx.employeeName}`,
    ctx.url ? `\nMożesz ponownie anulować lub przełożyć wizytę: ${ctx.url}` : '',
    emailSignature(ctx.salonName),
  ].filter(Boolean).join('\n');

  const bodyHtml = `<p>Dzień dobry <strong>${htmlEscape(ctx.clientFirstName)}</strong>,</p>
<p>Twoja wizyta została przełożona na nowy termin:</p>
<table cellpadding="6" cellspacing="0" style="border-collapse:collapse;margin:0 0 12px;">
  <tr><td style="color:#6b7280;">Termin:</td><td><strong>${htmlEscape(ctx.date)} o ${htmlEscape(ctx.time)}</strong></td></tr>
  <tr><td style="color:#6b7280;">Pracownik:</td><td>${htmlEscape(ctx.employeeName)}</td></tr>
</table>
${ctx.url ? `<p>Możesz ponownie anulować lub przełożyć wizytę: <a href="${ctx.url}" style="color:#ec4899;">${htmlEscape(ctx.url)}</a></p>` : ''}`;
  const emailHtml = emailHtmlWrap(emailSubject, bodyHtml, ctx.salonName);

  return {
    smsText,
    emailSubject,
    emailText,
    emailHtml,
    inAppTitle: 'Wizyta przełożona',
    inAppBody: `${ctx.clientFirstName} — ${ctx.date} o ${ctx.time}, ${ctx.employeeName}.`,
  };
}

// ---------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------

/**
 * Renderuje szablon dla danego typu powiadomienia. System jest
 * jednojęzyczny (PL) — patrz `memory/project_remove_en.md`.
 */
export function renderTemplate(
  type: NotificationType,
  ctx: TemplateContext,
): RenderedTemplate {
  switch (type) {
    case 'BOOKING_CONFIRMATION':
      return renderBookingConfirmation(ctx);
    case 'REMINDER_24H':
      return renderReminder24h(ctx);
    case 'CANCELLATION':
      return renderCancellation(ctx);
    case 'RESCHEDULED':
      return renderRescheduled(ctx);
    case 'STAFF_NEW_BOOKING':
      return {
        smsText: '',
        emailSubject: '',
        emailText: '',
        emailHtml: '',
        inAppTitle: 'Nowa rezerwacja przez portal',
        inAppBody: `${ctx.clientFirstName} — ${ctx.date} o ${ctx.time}, ${ctx.employeeName}. Usługi: ${ctx.servicesShort}.`,
      };
    case 'STAFF_CANCELLATION':
      return {
        smsText: '',
        emailSubject: '',
        emailText: '',
        emailHtml: '',
        inAppTitle: 'Klient anulował wizytę',
        inAppBody: `${ctx.clientFirstName} odwołał wizytę ${ctx.date} o ${ctx.time}, ${ctx.employeeName}.`,
      };
    case 'STAFF_RESCHEDULED':
      return {
        smsText: '',
        emailSubject: '',
        emailText: '',
        emailHtml: '',
        inAppTitle: 'Klient przełożył wizytę',
        inAppBody: `${ctx.clientFirstName} przełożył wizytę na ${ctx.date} o ${ctx.time}, ${ctx.employeeName}.`,
      };
    default: {
      const _exhaustive: never = type;
      throw new Error(`Brak szablonu dla typu: ${_exhaustive}`);
    }
  }
}
