/**
 * Dokleja prefix bazy SPA (`/stronka`) do absolutnych ścieżek `/api/...`
 * zwracanych przez backend (np. `GalleryItem.imageUrl` z F16).
 *
 * Powód: backend trzyma URL bez prefixu (`/api/gallery/files/<uuid>.webp`).
 * SPA działa pod `/stronka/`, a Vite proxy w dev oraz nginx-gateway w prod
 * obsługują tylko `/stronka/api/...`. Bez prefixu przeglądarka traktuje
 * `/api/...` jako root-relative i nigdy nie dochodzi do backendu.
 */
export function assetUrl(url: string | null | undefined): string {
  if (!url) return '';
  if (url.startsWith('/api/')) {
    const base = import.meta.env.BASE_URL.replace(/\/$/, '');
    return base + url;
  }
  return url;
}
