import { publicWebEnvironment } from '@/config/public-env';
import { resolveBrowserApiBase } from '../../http/api-base';

export const AUTH_TOKEN_KEY = 'telegram_system_access_token';
export const AUTH_RETURN_TO_KEY = 'telegram_system_auth_return_to';
export const AUTH_TOKEN_CHANGED_EVENT = 'telegram-system-auth-token-changed';
const AUTH_PATHS = new Set(['/login', '/register', '/forgot-password', '/reset-password']);

export function isAuthPath(pathname: string): boolean {
  return AUTH_PATHS.has(pathname);
}

export function getAccessToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(AUTH_TOKEN_KEY);
}

export function setAccessToken(token: string): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(AUTH_TOKEN_KEY, token);
  window.dispatchEvent(new Event(AUTH_TOKEN_CHANGED_EVENT));
}

export function clearAccessToken(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(AUTH_TOKEN_KEY);
  window.dispatchEvent(new Event(AUTH_TOKEN_CHANGED_EVENT));
}

export function rememberAuthReturnTo(path?: string): void {
  if (typeof window === 'undefined') return;
  const nextPath = normalizeAuthReturnTo(
    path ?? `${window.location.pathname}${window.location.search}${window.location.hash}`,
  );
  if (!nextPath) return;
  localStorage.setItem(AUTH_RETURN_TO_KEY, nextPath);
}

export function consumeAuthReturnTo(fallback?: string | null): string {
  const fallbackPath = normalizeAuthReturnTo(fallback);
  if (typeof window === 'undefined') return fallbackPath ?? '/';
  const value = localStorage.getItem(AUTH_RETURN_TO_KEY);
  localStorage.removeItem(AUTH_RETURN_TO_KEY);
  return fallbackPath ?? normalizeAuthReturnTo(value) ?? '/';
}

export function getAuthRedirectPath(path?: string): string {
  const nextPath =
    normalizeAuthReturnTo(
      path ??
        (typeof window === 'undefined'
          ? null
          : `${window.location.pathname}${window.location.search}${window.location.hash}`),
    ) ?? '/';
  return `/login?redirect=${encodeURIComponent(nextPath)}`;
}

export function getAuthRedirectParam(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('redirect');
}

export function normalizeAuthReturnTo(path?: string | null): string | null {
  if (!path || !path.startsWith('/')) return null;
  if (path.startsWith('//')) return null;
  // Browsers treat `\` as `/` and strip tab/CR/LF, so `/\evil.example` becomes `//evil.example`.
  if (/[\\\u0000-\u001f\u007f]/.test(path)) return null;
  const pathname = path.split(/[?#]/, 1)[0] || '/';
  if (isAuthPath(pathname)) return null;
  return path;
}

const LOGOUT_REVOKE_TIMEOUT_MS = 3000;

async function revokeServerSession(token: string): Promise<void> {
  try {
    await fetch(`${resolveBrowserApiBase(publicWebEnvironment.apiUrl)}/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'include',
      keepalive: true,
      signal: AbortSignal.timeout(LOGOUT_REVOKE_TIMEOUT_MS),
    });
  } catch {
    // A failed revoke must never block the local sign-out.
  }
}

export async function logout({ redirect = true }: { redirect?: boolean } = {}): Promise<void> {
  const token = getAccessToken();
  if (token) await revokeServerSession(token);
  clearAccessToken();
  if (redirect && typeof window !== 'undefined') {
    window.location.href = '/login';
  }
}
