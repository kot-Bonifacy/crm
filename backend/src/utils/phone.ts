import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';
import { BadRequestError } from './errors.js';

const DEFAULT_COUNTRY: CountryCode = 'PL';

/**
 * Normalizuje numer telefonu do formatu E.164 (np. "+48512345678").
 * Akceptuje wejścia z PL bez prefiksu (zakłada +48) oraz numery
 * międzynarodowe z prefiksem `+`.
 *
 * @throws BadRequestError jeśli numer jest nieprawidłowy lub niemożliwy
 *   do sparsowania.
 */
export function normalizePhoneE164(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new BadRequestError('Numer telefonu jest wymagany.');
  }
  const parsed = parsePhoneNumberFromString(trimmed, DEFAULT_COUNTRY);
  if (!parsed || !parsed.isValid()) {
    throw new BadRequestError('Nieprawidłowy numer telefonu.');
  }
  return parsed.number; // E.164, np. "+48512345678"
}
