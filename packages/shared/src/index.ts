/**
 * @crm/shared — wspolne typy DTO, schematy zod, enumy ról.
 * Faza 0: placeholder. Realna zawartosc dopisywana w Fazie 2+.
 */

export const SHARED_PACKAGE_VERSION = '0.1.0';

export type ApiError = {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
};

export type HealthResponse = {
  ok: boolean;
  service: string;
  version: string;
  timestamp: string;
};
