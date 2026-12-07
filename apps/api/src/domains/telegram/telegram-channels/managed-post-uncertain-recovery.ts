const RECONCILIATION_DELAYS_MS = [5 * 60_000, 15 * 60_000, 60 * 60_000];

export const MANAGED_POST_RECONCILIATION_BUDGET = RECONCILIATION_DELAYS_MS.length;
export const MANAGED_POST_MANUAL_ATTENTION =
  'Telegram publication outcome is uncertain; verify the message manually before taking further action.';

/** Count an attempt before starting readback, including an interrupted attempt. */
export function uncertainPublicationRetryAt(attempts: number, now: number) {
  const delay = RECONCILIATION_DELAYS_MS[attempts];
  return delay === undefined ? null : new Date(now + delay);
}
