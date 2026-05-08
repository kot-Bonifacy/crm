import { normalizeSearch } from '@crm/shared';

/**
 * Buduje wartość kolumny `Client.searchKey` z pól tekstowych klienta.
 * Łączy je spacjami i normalizuje (lowercase + strip diakrytyków).
 *
 * Nie zawiera telefonu — wyszukiwanie po phone idzie osobną gałęzią
 * `OR` po znormalizowanej kolumnie `phone` (zachowanej jako E.164).
 */
export function buildClientSearchKey(input: {
  firstName: string;
  lastName?: string | null;
  email?: string | null;
}): string {
  const parts = [input.firstName, input.lastName ?? '', input.email ?? '']
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .join(' ');
  return normalizeSearch(parts);
}
