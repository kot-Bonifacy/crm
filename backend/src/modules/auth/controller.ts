import type { Request, Response } from 'express';
import type { LoginRequest, LoginResponse, MeResponse, RefreshResponse } from '@crm/shared';
import { env } from '../../config/env.js';
import { ipFromReq } from '../../utils/audit.js';
import { UnauthorizedError } from '../../utils/errors.js';
import * as service from './service.js';

const REFRESH_COOKIE = 'crm_refresh';

function setRefreshCookie(res: Response, token: string, expiresAt: Date): void {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'strict',
    path: env.COOKIE_PATH,
    expires: expiresAt,
  });
}

function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'strict',
    path: env.COOKIE_PATH,
  });
}

export async function postLogin(
  req: Request,
  res: Response<LoginResponse>,
): Promise<void> {
  const result = await service.login(req.body as LoginRequest, { ip: ipFromReq(req) });
  setRefreshCookie(res, result.refreshToken, result.refreshTokenExpiresAt);
  res.json({
    user: result.user,
    accessToken: result.accessToken,
    expiresIn: result.expiresIn,
  });
}

export async function postRefresh(req: Request, res: Response<RefreshResponse>): Promise<void> {
  const token = req.cookies?.[REFRESH_COOKIE];
  if (!token) throw new UnauthorizedError('Brak refresh tokenu.');
  const result = await service.refresh(token);
  setRefreshCookie(res, result.refreshToken, result.refreshTokenExpiresAt);
  res.json({ accessToken: result.accessToken, expiresIn: result.expiresIn });
}

export async function postLogout(req: Request, res: Response): Promise<void> {
  const token = req.cookies?.[REFRESH_COOKIE];
  await service.logout(token);
  clearRefreshCookie(res);
  res.status(204).end();
}

export async function getMe(req: Request, res: Response<MeResponse>): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const user = await service.getMe(req.user.id);
  res.json({ user });
}
