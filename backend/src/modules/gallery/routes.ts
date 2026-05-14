import { Router, type Request, type Response, type NextFunction } from 'express';
import multer, { MulterError } from 'multer';
import { GalleryItemUpdateSchema, GalleryListQuerySchema } from '@crm/shared';
import { authenticate } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import {
  ACCEPTED_MIME_TYPES,
  MAX_UPLOAD_BYTES,
  resolveGalleryFile,
} from '../../infra/storage.js';
import { BadRequestError } from '../../utils/errors.js';
import * as controller from './controller.js';

export const galleryRouter: Router = Router();

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

/**
 * Multer — in-memory storage. Po przyjęciu bufora przekazujemy go do
 * sharpa (storage.processGalleryImage), który robi resize i zapisuje
 * dwie wersje na dysk. In-memory jest OK przy limicie 5 MB i pojedynczych
 * uploadach.
 *
 * fileFilter ograniczamy do JPG/PNG/WebP — sharp poradzi sobie ze wszystkimi.
 * Multer rzuca błąd, który łapiemy w errorHandlerze.
 */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!ACCEPTED_MIME_TYPES.includes(file.mimetype as typeof ACCEPTED_MIME_TYPES[number])) {
      cb(new BadRequestError(`Nieobsługiwany format pliku: ${file.mimetype}. Dozwolone: JPG, PNG, WebP.`));
      return;
    }
    cb(null, true);
  },
});

/**
 * Static-like endpoint do serwowania samych plików galerii. Bez auth —
 * portal publiczny musi wyświetlać miniatury bez tokena. Tylko GET, tylko
 * pliki `*.webp` z folderu uploads (path traversal blokowany w resolveGalleryFile).
 */
galleryRouter.get('/files/:filename', (req: Request, res: Response, next: NextFunction) => {
  const raw = req.params.filename;
  const filename = typeof raw === 'string' ? raw : '';
  const fullPath = resolveGalleryFile(filename);
  if (!fullPath) {
    next(new BadRequestError('Nieprawidłowa nazwa pliku.'));
    return;
  }
  res.sendFile(fullPath, { maxAge: '7d' }, (err: NodeJS.ErrnoException | undefined) => {
    if (!err) return;
    if (res.headersSent) {
      // Nagłówki już poszły — nie da się nadpisać statusu. Logujemy w next.
      next(err);
      return;
    }
    // sendFile dla brakującego pliku zwraca ENOENT — mapujemy na 404.
    if (err.code === 'ENOENT') {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Plik nie istnieje.' },
      });
      return;
    }
    next(err);
  });
});

// Reszta endpointów wymaga auth.
galleryRouter.use(authenticate);

galleryRouter.get(
  '/',
  validate(GalleryListQuerySchema, 'query'),
  wrap(controller.getList),
);

/**
 * Multer rzuca `MulterError` z code `LIMIT_FILE_SIZE` / `LIMIT_UNEXPECTED_FILE`,
 * które domyślnie wpadają w 500. Mapujemy je na 400 (BadRequest) — błąd
 * klienta, nie serwera.
 */
function uploadWithMapping(req: Request, res: Response, next: NextFunction): void {
  upload.single('image')(req, res, (err: unknown) => {
    if (err instanceof MulterError) {
      const message =
        err.code === 'LIMIT_FILE_SIZE'
          ? `Plik za duży. Maksymalny rozmiar to ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`
          : err.code === 'LIMIT_UNEXPECTED_FILE'
            ? 'Nieoczekiwane pole pliku — użyj pola "image".'
            : `Błąd uploadu: ${err.message}`;
      next(new BadRequestError(message));
      return;
    }
    next(err);
  });
}

galleryRouter.post('/', uploadWithMapping, wrap(controller.postItem));

galleryRouter.patch(
  '/:id',
  validate(GalleryItemUpdateSchema, 'body'),
  wrap(controller.patchItem),
);

galleryRouter.delete('/:id', wrap(controller.deleteItem));
