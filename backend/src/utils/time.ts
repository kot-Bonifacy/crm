/**
 * Pomocniki dat / godzin dla operacji grafikowych. Zakładamy, że proces
 * działa w strefie `TZ=Europe/Warsaw` (kontenery + .env.test). Wszystkie
 * funkcje typu *Local* operują w strefie procesu — to świadomy wybór,
 * żeby "dzień kalendarzowy" w grafikach mapował się na dzień, w którym
 * salon faktycznie pracuje, a nie na UTC.
 */

/** Wyłuskuje "YYYY-MM-DD" z `Date` zapisanej w bazie (jako 00:00:00Z). */
export function dateOnlyISO(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** "YYYY-MM-DD" w strefie procesu (lokalnej). Używaj dla momentów wizyt. */
export function dateOnlyLocal(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** "HH:MM" w strefie procesu. Używaj do porównań z polami Schedule.startTime/endTime. */
export function timeOfDayLocal(d: Date): string {
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

/** Parsuje "YYYY-MM-DD" do `Date` ustawionej na 00:00:00Z (UTC) — format zapisu w bazie. */
export function parseDateOnly(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0));
}

/**
 * Łączy dzień (ISO "YYYY-MM-DD") z godziną "HH:MM", interpretując całość
 * w lokalnej strefie procesu. Zwracany Date to konkretny instant.
 */
export function combineDateAndTime(iso: string, hhmm: string): Date {
  return new Date(`${iso}T${hhmm}:00`);
}

/** Następny dzień kalendarzowy w postaci ISO "YYYY-MM-DD". */
export function nextDayISO(iso: string): string {
  const base = parseDateOnly(iso);
  const next = new Date(base.getTime() + 24 * 60 * 60 * 1000);
  return dateOnlyISO(next);
}

/** Dodaje minuty do Date (zwraca nowy obiekt). */
export function addMinutes(d: Date, minutes: number): Date {
  return new Date(d.getTime() + minutes * 60 * 1000);
}
