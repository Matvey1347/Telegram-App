import { decimal } from './decimal';

/** Incoming bank payment in our terms (decimal string amount, ISO currency). */
export type IncomingPayment = {
  externalId: string;
  amount: string;
  currency: string;
  comment: string;
  paidAt: Date;
};

/** An unpaid sale a payment may belong to. `outstanding` is a decimal string. */
export type PaymentCandidate = {
  saleId: string;
  reference: string;
  advertiserName: string;
  outstanding: string;
  currency: string;
};

export type PaymentMatch =
  | { kind: 'MATCHED'; saleId: string; by: 'REFERENCE' | 'AMOUNT' }
  | { kind: 'AMBIGUOUS'; saleIds: string[] }
  | { kind: 'UNMATCHED' }
  | { kind: 'CALL_OWNER'; reason: string };

const CURRENCY_BY_ISO_NUMBER: Record<number, string> = {
  980: 'UAH',
  840: 'USD',
  978: 'EUR',
  985: 'PLN',
};

// Crypto and BLIK are not auto-closed: the agent calls the owner.
const OWNER_ONLY = /\b(usdt|btc|eth|ton|blik|crypto)\b|крипт/i;

/** Parses a Monobank `StatementItem` webhook; null for outgoing or foreign payloads. */
export function parseMonobankWebhook(payload: unknown): IncomingPayment | null {
  const root = payload as {
    type?: unknown;
    data?: { statementItem?: Record<string, unknown> };
  } | null;
  if (root?.type !== 'StatementItem') return null;
  const item = root.data?.statementItem;
  if (!item) return null;
  const { id, time, amount, currencyCode, comment } = item;
  if (typeof id !== 'string' || typeof time !== 'number') return null;
  if (typeof amount !== 'number' || amount <= 0) return null;
  const currency = CURRENCY_BY_ISO_NUMBER[Number(currencyCode)];
  if (!currency) return null;
  return {
    externalId: id,
    amount: decimal(amount).div(100).toString(),
    currency,
    comment: typeof comment === 'string' ? comment : '',
    paidAt: new Date(time * 1000),
  };
}

/** Whole-token mention, so `ad-s1` does not match inside `ad-s10`. */
function mentions(comment: string, reference: string) {
  if (!reference) return false;
  const escaped = reference
    .toLowerCase()
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(
    `(?<![\\p{L}\\p{N}-])${escaped}(?![\\p{L}\\p{N}-])`,
    'u',
  ).test(comment);
}

/** Never guesses: reference first, then a unique exact outstanding amount. */
export function matchIncomingPayment(
  payment: IncomingPayment,
  candidates: PaymentCandidate[],
): PaymentMatch {
  if (OWNER_ONLY.test(payment.comment))
    return {
      kind: 'CALL_OWNER',
      reason: 'Crypto or BLIK payment is confirmed by the owner',
    };
  const comment = payment.comment.toLowerCase();
  const byReference = candidates.filter((c) => mentions(comment, c.reference));
  if (byReference.length === 1)
    return { kind: 'MATCHED', saleId: byReference[0].saleId, by: 'REFERENCE' };
  const pool = byReference.length > 1 ? byReference : candidates;
  const fits = pool.filter(
    (c) =>
      c.currency === payment.currency &&
      decimal(c.outstanding).eq(payment.amount),
  );
  if (fits.length === 1)
    return { kind: 'MATCHED', saleId: fits[0].saleId, by: 'AMOUNT' };
  if (fits.length > 1)
    return { kind: 'AMBIGUOUS', saleIds: fits.map((c) => c.saleId) };
  return { kind: 'UNMATCHED' };
}
