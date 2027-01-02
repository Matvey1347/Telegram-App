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

/**
 * For Nexeloq framed by Telegram Web: a Lax cookie never works there. A
 * partitioned one stays inside that top-level site, but any other frame there
 * (a foreign Mini App) still sends it. So CSRF protection is checkSessionOrigin
 * plus GET handlers that change nothing, not the Partitioned flag.
 */
function embeddedCookieOptions(request: Request) {
  return {
    ...cookieOptions(request),
    secure: true,
    sameSite: 'none' as const,
    partitioned: true,
  };
}

function hasTrustedSource(request: Request) {
  const { origin, referer } = request.headers;
  const source = origin ?? corsOrigins(referer)[0];
  return Boolean(source) && apiCorsOrigins().includes(source);
}

/** The page knows it is framed; a foreign page cannot send this header past CORS. */
export function isEmbeddedSession(request: Request) {
  return (
    request.headers['x-embedded-session'] === '1' && hasTrustedSource(request)
  );
}

export function setSessionCookie(
  request: Request,
  response: Response,
  token: string,
) {
  response.cookie(cookieName, token, {
    ...(isEmbeddedSession(request)
      ? embeddedCookieOptions(request)
      : cookieOptions(request)),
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

  return token;
}

export function checkSessionOrigin(request: Request) {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) {
    if (!hasTrustedSource(request)) {
      throw new ForbiddenException('Untrusted request origin');
    }
  }
}

export function clearSessionCookie(response: Response) {
  // Sign-out revokes every session, so drop whichever cookie this browser holds.
  response.clearCookie(cookieName, cookieOptions(response.req));
  response.clearCookie(cookieName, embeddedCookieOptions(response.req));
}
