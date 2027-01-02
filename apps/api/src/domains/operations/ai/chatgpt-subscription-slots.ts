import { createHash } from 'node:crypto';
import { aiRecord } from './ai-pricing';

/** Runs at once on one ChatGPT account. Under the gateway's limit of 8, so other AI work still fits. */
export const SUBSCRIPTION_PARALLEL = 6;

/** The first slot keeps the account's own key; the others fit the same 64-character column. */
export const leaseKeys = (account: string) => Array.from({ length: SUBSCRIPTION_PARALLEL }, (_, slot) =>
  slot ? createHash('sha256').update(`${account}:${slot}`).digest('hex') : account);

/** The CLI may soon renew this login. A renewal spends the old refresh token, so it must run alone:
 * two parallel renewals would end the sign-in. */
export function loginRefreshDue(auth: string, now = Date.now()) {
  try {
    const login = aiRecord(JSON.parse(auth) as unknown);
    const token = aiRecord(login.tokens).access_token;
    let expires: unknown;
    try {
      expires = typeof token === 'string'
        ? aiRecord(JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()) as unknown).exp
        : undefined;
    } catch { /* An unreadable expiry falls back to the refresh timestamp. */ }
    // Codex 0.179 checks expiry first (five-minute window), and uses last_refresh only if absent.
    if (typeof expires === 'number' && Number.isFinite(expires)) return expires * 1000 - now <= 10 * 60_000;
    // Allow time for a run to finish before the CLI's eight-day threshold.
    return typeof login.last_refresh === 'string' && now - Date.parse(login.last_refresh) > 8 * 86_400_000 - 3_600_000;
  } catch {
    return false;
  }
}
