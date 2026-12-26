import { getAdSaleCheckoutAttempt, isAdSaleCheckoutUncertain } from "./ad-sale-checkout-attempt";

/**
 * What the step window sent, by draft. It is kept for all tabs of the browser: the same draft goes out under one key from
 * any of them, so the server records one deal, and a changed form is told from the one that was sent.
 */
export type AdSaleAttempt = {
  key: string;
  draftIds: string[];
  /** Fingerprint of the request that went out and may have been recorded; `UNKNOWN` when only the key is known. */
  sent?: string;
  /** Fingerprint without post choice, only for a request that had no post. */
  postlessSent?: string;
  postlessPlans?: (string | null)[];
  /** The client as typed in the sent form. */
  contact?: string;
  /** Placements that were sent with a post, as `postTarget` names them. */
  posts?: string[];
  /** A request with other answers may have gone out under the key too: a deal found by it may hold those. */
  mixed?: boolean;
  /** A deal found by the key may not come from this request: it was there before, the server could not say, or another
   * device has the key. Only the server's answer to the request itself can tell. */
  unproven?: boolean;
  /** The seller already knows what became of it. */
  told?: boolean;
  at: number;
};

export const UNKNOWN = "?";
const KEPT_FOR = 14 * 24 * 60 * 60_000, KEPT = 50;
const storageKey = (workspaceId: string) => `telegram-ad-sale:sent-attempts:${workspaceId}`;

export const postTarget = (channelId: string, scheduledAt: string) => `${channelId} ${new Date(scheduledAt).toISOString()}`;

/** Short and equal for equal requests; it only has to notice a change, so 53 bits are enough. */
export function fingerprint(value: unknown) {
  const text = JSON.stringify(value);
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${text.length}:${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}

function read(workspaceId: string): AdSaleAttempt[] {
  if (typeof window === "undefined") return [];
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey(workspaceId)) ?? "[]");
    return Array.isArray(saved) ? (saved as AdSaleAttempt[]).filter(item => item.at > Date.now() - KEPT_FOR) : [];
  } catch {
    return [];
  }
}

export function saveAdSaleAttempt(attempt: AdSaleAttempt, workspaceId: string) {
  // The latest attempt owns the draft.
  const others = read(workspaceId).filter(item => item.key !== attempt.key)
    .map(item => ({ ...item, draftIds: item.draftIds.filter(id => !attempt.draftIds.includes(id)) }));
  localStorage.setItem(storageKey(workspaceId), JSON.stringify([...others, attempt].slice(-KEPT)));
}

/** An attempt of the classic window whose answer never came: only its key is known. */
function classicAttempt(workspaceId: string): AdSaleAttempt | undefined {
  if (!isAdSaleCheckoutUncertain(workspaceId)) return undefined;
  const key = getAdSaleCheckoutAttempt(workspaceId);
  return read(workspaceId).some(item => item.key === key) ? undefined : { key, draftIds: [], sent: UNKNOWN, at: Date.now() };
}

/**
 * What was sent from this form. A form with a key of its own (`draftKey`) is known by it alone: another sale may have been
 * saved over its draft in another tab, and then the attempt found by the draft is not of this form.
 */
export const findAdSaleAttempt = (draftIds: string[], workspaceId: string, draftKey?: string) =>
  read(workspaceId).findLast(item => draftKey ? item.key === draftKey : item.draftIds.some(id => draftIds.includes(id)));

/**
 * The attempt this form goes out as. Without a stored one the key comes from the draft itself, so two tabs, a later day
 * and, through the key a saved draft carries (`draftKey`), another device all send the sale under the same key.
 */
export function adSaleAttemptOf(draftIds: string[], savedDraftId: string | undefined, workspaceId: string, draftKey?: string): AdSaleAttempt {
  const known = findAdSaleAttempt(draftIds, workspaceId, draftKey) ?? classicAttempt(workspaceId);
  const own = savedDraftId ?? draftIds[0];
  return known ? { ...known, draftIds: [...new Set([...known.draftIds, ...draftIds])] }
    : { key: draftKey ?? (own ? `draft-${own}` : crypto.randomUUID()), draftIds, at: Date.now() };
}

/**
 * The draft `from` goes on as `to`, and what was sent from it goes along; another tab may still show it as `from`.
 * What was sent from another draft that had the id `to` stays with that one, which is `freed` now or gone.
 * `same`: the draft was a copy of `to` already, so nothing there is another draft's.
 */
export function moveAdSaleAttempts({ from, to, freed, same }: { from: string; to: string; freed?: string; same: boolean }, workspaceId: string) {
  if (from === to) return;
  localStorage.setItem(storageKey(workspaceId), JSON.stringify(read(workspaceId).map(item => {
    if (item.draftIds.includes(from)) return { ...item, draftIds: [...new Set([...item.draftIds, to])] };
    return same ? item : { ...item, draftIds: item.draftIds.flatMap(id => id !== to ? [id] : freed ? [freed] : []) };
  })));
}

/** The key goes to the server with a saved draft: from now on another device may record a deal under it. */
export function shareAdSaleAttempt(attempt: AdSaleAttempt, workspaceId: string) {
  if (attempt.sent) saveAdSaleAttempt({ ...attempt, unproven: true }, workspaceId);
  return attempt.key;
}

/** Attempts whose outcome the seller has not been told. */
export const untoldAdSaleAttempts = (workspaceId: string) =>
  [...read(workspaceId).filter(item => item.sent && !item.told), classicAttempt(workspaceId)].filter(item => item !== undefined);
