// Email + password sign-in for the private progress host. The password is never stored:
// it is verified by the Nexeloq API (same accounts as the app) and only the allowed
// emails get a signed, HttpOnly session cookie.
import { createHmac, timingSafeEqual } from 'node:crypto';

const COOKIE = 'progress_session';
const MAX_AGE = 30 * 24 * 60 * 60;
const sign = (secret, payload) => createHmac('sha256', secret).update(payload).digest('base64url');

export function sessionCookie(secret, email, now = Date.now()) {
  const payload = `${Math.floor(now / 1000) + MAX_AGE}.${Buffer.from(email).toString('base64url')}`;
  return `${COOKIE}=${payload}.${sign(secret, payload)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${MAX_AGE}`;
}

export function hasSession(secret, cookieHeader = '', allowed = new Set(), now = Date.now()) {
  const raw = cookieHeader.split(';').map(s => s.trim()).find(s => s.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  const parts = raw?.split('.');
  if (parts?.length !== 3) return false;
  const payload = `${parts[0]}.${parts[1]}`, expected = Buffer.from(sign(secret, payload)), given = Buffer.from(parts[2]);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  return Number(parts[0]) * 1000 > now && allowed.has(Buffer.from(parts[1], 'base64url').toString());
}

export function createLoginGuard({ apiUrl, allowedEmails, fetchImpl = fetch, maxFailures = 8, windowMs = 10 * 60 * 1000 }) {
  const allowed = new Set(String(allowedEmails ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean));
  const failures = new Map();
  const blocked = (ip, now) => (failures.get(ip) ?? []).filter(t => now - t < windowMs).length >= maxFailures;
  return {
    allowed,
    enabled: allowed.size > 0 && Boolean(apiUrl),
    // Returns the normalized email on success, otherwise 'invalid' | 'rate' | 'unavailable'.
    async verify(ip, email, password, now = Date.now()) {
      if (blocked(ip, now)) return 'rate';
      const normalized = String(email ?? '').trim().toLowerCase();
      let ok = false;
      if (allowed.has(normalized) && typeof password === 'string' && password.length > 0 && password.length <= 200) {
        try {
          const response = await fetchImpl(apiUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: normalized, password }), signal: AbortSignal.timeout(8000) });
          if (response.status >= 500) return 'unavailable';
          ok = response.ok;
        } catch { return 'unavailable'; }
      }
      if (ok) return normalized;
      failures.set(ip, [...(failures.get(ip) ?? []).filter(t => now - t < windowMs), now]);
      return 'invalid';
    },
  };
}
