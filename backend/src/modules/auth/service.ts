import bcrypt from 'bcrypt';
import { RoleSchema, type AuthUser, type LoginRequest, type Role } from '@crm/shared';
import { prisma } from '../../infra/prisma.js';
import { audit } from '../../utils/audit.js';
import { UnauthorizedError } from '../../utils/errors.js';
import {
  accessTokenTtlSeconds,
  refreshTokenTtlSeconds,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from './jwt.js';

type LoginCtx = { ip: string | null };

export type LoginOutcome = {
  user: AuthUser;
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
};

export async function login(input: LoginRequest, ctx: LoginCtx): Promise<LoginOutcome> {
  const user = await prisma.user.findUnique({ where: { email: input.email } });

  // Stałe komunikaty błędu — nie ujawniamy które pole było złe.
  const failed = async (reason: string) => {
    await audit({
      action: 'auth.login.failed',
      entity: 'User',
      entityId: input.email,
      ip: ctx.ip,
      metadata: { reason },
    });
    throw new UnauthorizedError('Nieprawidłowy e-mail lub hasło.');
  };

  if (!user) return failed('user_not_found');
  if (!user.active) return failed('user_inactive');

  const ok = await bcrypt.compare(input.password, user.passwordHash);
  if (!ok) return failed('bad_password');

  const role = RoleSchema.parse(user.role);
  const accessToken = signAccessToken({ id: user.id, email: user.email, role });
  const { token: refreshToken, jti } = signRefreshToken({ userId: user.id });
  const refreshTokenExpiresAt = new Date(Date.now() + refreshTokenTtlSeconds() * 1000);

  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      token: jti,
      expiresAt: refreshTokenExpiresAt,
    },
  });

  await audit({
    userId: user.id,
    action: 'auth.login.success',
    entity: 'User',
    entityId: String(user.id),
    ip: ctx.ip,
  });

  return {
    user: toAuthUser(user, role),
    accessToken,
    expiresIn: accessTokenTtlSeconds(),
    refreshToken,
    refreshTokenExpiresAt,
  };
}

export type RefreshOutcome = {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
};

/**
 * Rotacja: zużyty refresh token jest revokowany, wystawiamy nowy.
 * Wykrycie reuse'u (token już revoked) → unieważniamy wszystkie tokeny usera.
 */
export async function refresh(rawToken: string): Promise<RefreshOutcome> {
  let payload;
  try {
    payload = verifyRefreshToken(rawToken);
  } catch {
    throw new UnauthorizedError('Refresh token nieprawidłowy lub wygasł.');
  }

  const stored = await prisma.refreshToken.findUnique({ where: { token: payload.jti } });
  if (!stored) throw new UnauthorizedError('Refresh token nieznany.');

  if (stored.revoked) {
    // Reuse zużytego tokenu — potencjalna kradzież. Wyloguj usera ze wszystkich sesji.
    await prisma.refreshToken.updateMany({
      where: { userId: stored.userId, revoked: false },
      data: { revoked: true },
    });
    await audit({
      userId: stored.userId,
      action: 'auth.refresh.reuse_detected',
      entity: 'User',
      entityId: String(stored.userId),
    });
    throw new UnauthorizedError('Refresh token został unieważniony.');
  }

  if (stored.expiresAt.getTime() <= Date.now()) {
    throw new UnauthorizedError('Refresh token wygasł.');
  }

  const user = await prisma.user.findUnique({ where: { id: stored.userId } });
  if (!user || !user.active) throw new UnauthorizedError('Konto nieaktywne.');

  const role = RoleSchema.parse(user.role);
  const accessToken = signAccessToken({ id: user.id, email: user.email, role });
  const { token: refreshToken, jti } = signRefreshToken({ userId: user.id });
  const refreshTokenExpiresAt = new Date(Date.now() + refreshTokenTtlSeconds() * 1000);

  await prisma.$transaction([
    prisma.refreshToken.update({
      where: { token: stored.token },
      data: { revoked: true },
    }),
    prisma.refreshToken.create({
      data: { userId: user.id, token: jti, expiresAt: refreshTokenExpiresAt },
    }),
  ]);

  return {
    accessToken,
    expiresIn: accessTokenTtlSeconds(),
    refreshToken,
    refreshTokenExpiresAt,
  };
}

/** Revoke konkretnego refresh tokenu (current session). Idempotentne. */
export async function logout(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  let jti: string;
  try {
    jti = verifyRefreshToken(rawToken).jti;
  } catch {
    return; // zły / wygasły token — i tak czyścimy cookie po stronie controllera
  }
  await prisma.refreshToken
    .updateMany({ where: { token: jti, revoked: false }, data: { revoked: true } })
    .catch(() => undefined);
}

export async function getMe(userId: number): Promise<AuthUser> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !user.active) throw new UnauthorizedError('Konto nie istnieje lub jest nieaktywne.');
  return toAuthUser(user, RoleSchema.parse(user.role));
}

function toAuthUser(
  user: {
    id: number;
    email: string;
    firstName: string;
    lastName: string;
    active: boolean;
    bookable: boolean;
    color: string | null;
  },
  role: Role,
): AuthUser {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    role,
    active: user.active,
    bookable: user.bookable,
    color: user.color,
  };
}
