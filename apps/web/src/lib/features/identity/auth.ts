import { publicWebEnvironment } from '@/config/public-env';
import { keepDesign, withoutNewDesign } from '@/lib/new-design-url';
import { resolveBrowserApiBase } from '../../http/api-base';

export const AUTH_TOKEN_KEY = 'telegram_system_access_token';
export const AUTH_RETURN_TO_KEY = 'telegram_system_auth_return_to';
export const SESSION_HINT = 'telegram_system_session_state';
export const QUERY_PERSIST_STORAGE_KEY = 'telegram-system-react-query-cache';
const AUTH_PATHS = new Set(['/login', '/register', '/forgot-password', '/reset-password']);

export function isAuthPath(pathname: string): boolean {
  return AUTH_PATHS.has(withoutNewDesign(pathname));
}

/** Inside Telegram Web the app is a third-party frame, where the usual session cookie is not kept. */
export function embeddedSessionHeaders(): Record<string, string> {
  return typeof window !== 'undefined' && window.parent !== window ? { 'X-Embedded-Session': '1' } : {};
}

// A hint for cache writes and cross-tab logout. Only /auth/me grants access.
export function sessionHint() {
  return typeof window === 'undefined' ? null : localStorage.getItem(SESSION_HINT);
}

export function markSession(state: 'active' | 'signed-out') {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(AUTH_TOKEN_KEY);
  localStorage.setItem(SESSION_HINT, state);
  if (state === 'signed-out') localStorage.removeItem(QUERY_PERSIST_STORAGE_KEY);
  window.dispatchEvent(new Event(SESSION_HINT));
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

let leavingForLogin = false;

/** The login page is already loading in full: a router redirect now would show the form and then reload it. */
export const isLeavingForLogin = () => leavingForLogin;

export const LOGIN_LOAD_RETRY_MS = 5000;

/** Ends the local session and opens `loginPath` with a full load, once however many requests answered 401. */
export function leaveForLogin(loginPath: string): void {
  const first = !leavingForLogin;
  leavingForLogin = true; // before markSession: its listeners redirect too
  markSession('signed-out');
  if (!first) return;
  const load = () => { window.location.href = loginPath; };
  load();
  // Still here: the member pressed Stop or came back to this page. A new full load replaces one that is only slow.
  window.setTimeout(load, LOGIN_LOAD_RETRY_MS);
}

export function getAuthRedirectPath(path?: string): string {
  const nextPath =
    normalizeAuthReturnTo(
      path ??
        (typeof window === 'undefined'
          ? null
          : `${window.location.pathname}${window.location.search}${window.location.hash}`),
    ) ?? '/';
  return keepDesign(`/login?redirect=${encodeURIComponent(nextPath)}`);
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

async function revokeServerSession(): Promise<void> {
  try {
    await fetch(`${resolveBrowserApiBase(publicWebEnvironment.apiUrl)}/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      keepalive: true,
      signal: AbortSignal.timeout(LOGOUT_REVOKE_TIMEOUT_MS),
    });
  } catch {
    // A failed revoke must never block the local sign-out.
  }
}

export async function logout({ redirect = true }: { redirect?: boolean } = {}): Promise<void> {
  const revocation = revokeServerSession();
  markSession('signed-out');
  await revocation;
  if (redirect && typeof window !== 'undefined') leaveForLogin(keepDesign('/login'));
  else markSession('signed-out');
}
