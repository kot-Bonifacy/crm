import jwt, { type SignOptions } from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import type { Role } from '@crm/shared';
import { env } from '../../config/env.js';

export type AccessTokenPayload = {
  sub: number;
  email: string;
  role: Role;
  type: 'access';
};

export type RefreshTokenPayload = {
  sub: number;
  jti: string;
  type: 'refresh';
};

export function signAccessToken(input: { id: number; email: string; role: Role }): string {
  const payload: AccessTokenPayload = {
    sub: input.id,
    email: input.email,
    role: input.role,
    type: 'access',
  };
  const opts: SignOptions = { expiresIn: env.JWT_ACCESS_TTL as SignOptions['expiresIn'] };
  return jwt.sign(payload, env.JWT_SECRET, opts);
}

export function signRefreshToken(input: { userId: number; jti?: string }): {
  token: string;
  jti: string;
} {
  const jti = input.jti ?? randomUUID();
  const payload: RefreshTokenPayload = { sub: input.userId, jti, type: 'refresh' };
  const opts: SignOptions = { expiresIn: env.JWT_REFRESH_TTL as SignOptions['expiresIn'] };
  const token = jwt.sign(payload, env.JWT_REFRESH_SECRET, opts);
  return { token, jti };
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const decoded = jwt.verify(token, env.JWT_SECRET) as unknown as AccessTokenPayload;
  if (decoded.type !== 'access') throw new Error('Wrong token type');
  return decoded;
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  const decoded = jwt.verify(token, env.JWT_REFRESH_SECRET) as unknown as RefreshTokenPayload;
  if (decoded.type !== 'refresh') throw new Error('Wrong token type');
  return decoded;
}

/** Sekundy do wygaśnięcia access tokenu (do zwrócenia w body) — wyliczone z TTL. */
export function accessTokenTtlSeconds(): number {
  return parseTtlToSeconds(env.JWT_ACCESS_TTL);
}

export function refreshTokenTtlSeconds(): number {
  return parseTtlToSeconds(env.JWT_REFRESH_TTL);
}

function parseTtlToSeconds(ttl: string): number {
  const match = /^(\d+)\s*([smhd])$/.exec(ttl.trim());
  if (!match) {
    const asNum = Number(ttl);
    if (Number.isFinite(asNum) && asNum > 0) return Math.floor(asNum);
    throw new Error(`Niepoprawny format TTL: ${ttl}`);
  }
  const value = Number(match[1]);
  const unit = match[2];
  switch (unit) {
    case 's':
      return value;
    case 'm':
      return value * 60;
    case 'h':
      return value * 60 * 60;
    case 'd':
      return value * 60 * 60 * 24;
    default:
      throw new Error(`Niepoprawna jednostka TTL: ${unit}`);
  }
}
