/**
 * Storage uploadów galerii (Faza 16).
 *
 * Decyzja Fazy 16: pliki trzymamy w `/data/uploads/gallery/` wewnątrz
 * kontenera (= `./sqlite_data/uploads/gallery/` na hoście). Reużywamy
 * istniejący wolumen `./sqlite_data:/data`, więc snapshot VPS-a łapie
 * razem bazę i zdjęcia (CLAUDE.md sekcja 10).
 *
 * Format: wszystko konwertujemy do WebP (`sharp`) — pełen rozmiar
 * (max 1600px szerokości, jakość 85) + thumbnail 400×400 (cover, jakość 80).
 * Jeden format = mniej decyzji w UI; WebP jest świetny stosunkiem
 * jakości do rozmiaru i wszystkie nowoczesne przeglądarki go obsługują.
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';

const UPLOADS_BASE = process.env.UPLOADS_DIR ?? '/data/uploads';
// path.resolve normalizuje względną ścieżkę (./tmp/test-uploads) do
// absolutnej — wymaganej przez `res.sendFile` i `fs.mkdir`.
const GALLERY_DIR = path.resolve(UPLOADS_BASE, 'gallery');

/**
 * Maksymalna szerokość prezentacyjnego zdjęcia. Wyższe nie ma sensu
 * przy 4-10 pracownikach × 20 zdjęć (zapas dysku VPS-a) i przy widoku
 * portalu (lightbox jest fullscreen, więc 1600px starczy na monitor 4K).
 */
const MAX_WIDTH_PX = 1600;
const THUMB_SIZE_PX = 400;
const FULL_QUALITY = 85;
const THUMB_QUALITY = 80;

/** Maksymalny rozmiar uploadu przyjęty od klienta (przed konwersją). */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

/** MIME typy akceptowane na wejściu. Sharp poradzi sobie ze wszystkimi. */
export const ACCEPTED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export const PUBLIC_URL_PREFIX = '/api/gallery/files';

export async function ensureGalleryDir(): Promise<void> {
  await fs.mkdir(GALLERY_DIR, { recursive: true });
}

export function galleryDir(): string {
  return GALLERY_DIR;
}

export type ProcessedImage = {
  imageUrl: string;
  thumbnailUrl: string;
  fullPath: string;
  thumbPath: string;
};

/**
 * Bierze bufor uploadu (po multerze), normalizuje przez sharp do WebP,
 * zapisuje obie wersje na dysku i zwraca publiczne URL-e gotowe do
 * zapisania w `GalleryItem`.
 *
 * Nazewnictwo plików: `<uuid>.webp` i `<uuid>.thumb.webp`. UUID jako
 * nazwa = brak konfliktów i niemożność zgadnięcia URL-a innego zdjęcia.
 */
export async function processGalleryImage(buffer: Buffer): Promise<ProcessedImage> {
  await ensureGalleryDir();

  const id = crypto.randomUUID();
  const fullName = `${id}.webp`;
  const thumbName = `${id}.thumb.webp`;
  const fullPath = path.join(GALLERY_DIR, fullName);
  const thumbPath = path.join(GALLERY_DIR, thumbName);

  await sharp(buffer)
    .rotate() // honoruj EXIF orientation
    .resize({
      width: MAX_WIDTH_PX,
      withoutEnlargement: true,
      fit: 'inside',
    })
    .webp({ quality: FULL_QUALITY })
    .toFile(fullPath);

  await sharp(buffer)
    .rotate()
    .resize({
      width: THUMB_SIZE_PX,
      height: THUMB_SIZE_PX,
      fit: 'cover',
      position: 'attention', // sharp wybiera "interesujący" fragment
    })
    .webp({ quality: THUMB_QUALITY })
    .toFile(thumbPath);

  return {
    imageUrl: `${PUBLIC_URL_PREFIX}/${fullName}`,
    thumbnailUrl: `${PUBLIC_URL_PREFIX}/${thumbName}`,
    fullPath,
    thumbPath,
  };
}

/**
 * Usuwa pliki zdjęcia z dysku. Cichego try/catch, bo orphany na dysku
 * są mniej szkodliwe niż błąd 500 przy DELETE z poziomu UI.
 */
export async function removeGalleryImage(
  imageUrl: string,
  thumbnailUrl: string | null,
): Promise<void> {
  const candidates = [imageUrl, thumbnailUrl].filter((u): u is string => !!u);
  for (const url of candidates) {
    if (!url.startsWith(PUBLIC_URL_PREFIX + '/')) continue;
    const filename = url.slice(PUBLIC_URL_PREFIX.length + 1);
    // Defense: nie pozwalamy `..` ani separatorów w nazwie pliku
    if (filename.includes('/') || filename.includes('\\') || filename.includes('..')) {
      continue;
    }
    const full = path.join(GALLERY_DIR, filename);
    try {
      await fs.unlink(full);
    } catch {
      // ignore — plik mógł już zostać usunięty z dysku ręcznie
    }
  }
}

/**
 * Pobiera bezpieczną ścieżkę do pliku na podstawie nazwy z URL.
 * Zwraca null jeśli nazwa wygląda podejrzanie (path traversal).
 */
export function resolveGalleryFile(filename: string): string | null {
  if (!filename) return null;
  if (filename.includes('/') || filename.includes('\\') || filename.includes('..')) {
    return null;
  }
  // Akceptujemy tylko `.webp` — wszystkie pliki w galerii są w WebP.
  if (!/^[A-Za-z0-9_.-]+\.webp$/.test(filename)) return null;
  return path.join(GALLERY_DIR, filename);
}
