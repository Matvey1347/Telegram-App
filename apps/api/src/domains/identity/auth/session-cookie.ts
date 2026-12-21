import { ForbiddenException } from '@nestjs/common';
import { apiCorsOrigins, corsOrigins } from '../../../common/http/cors-origins';
import type { Request, Response } from 'express';
import { runtimeEnvironmentName } from '../../../config/deployment-config';

export const sessionSeconds = 7 * 24 * 60 * 60;
const cookieName = 'session';

function cookieOptions(request: Request) {
  return {
    httpOnly: true,
    secure:
      runtimeEnvironmentName() !== 'development' ||
      request.hostname !== 'localhost',
    sameSite: 'lax' as const,
    path: '/',
  };
}

export function setSessionCookie(
  request: Request,
  response: Response,
  token: string,
) {
  response.cookie(cookieName, token, {
    ...cookieOptions(request),
    maxAge: sessionSeconds * 1000,
  });
}

export function sessionFromCookie(request: Request) {
  const prefix = cookieName + '=';
  const token =
    request.headers.cookie
      ?.split(';')
      .map((pair) => pair.trim())
      .find((pair) => pair.startsWith(prefix))
      ?.slice(prefix.length) || null;

  // Passport tries Bearer first. Only the cookie fallback needs CSRF checks.
  if (token && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) {
    const { origin, referer } = request.headers;
    const source = origin ?? corsOrigins(referer)[0];
    if (!source || !apiCorsOrigins().includes(source)) {
      throw new ForbiddenException('Untrusted request origin');
    }
  }
  return token;
}

export function clearSessionCookie(response: Response) {
  response.clearCookie(cookieName, cookieOptions(response.req));
}
