import type { TelegramAdSale } from "@telegram-system/shared";
import { ZERO, dec, fitsMoneyColumn, jsonSafeBelow, kept, max, min, sent, sum, text } from "@/lib/features/growth/payment-money";
import type { PaymentDraft } from "./ad-sales-sale-detail-editors";
import { toNumber } from "@/lib/features/growth/telegram-ad-sales";

const ONE = BigInt(1);

type StoredPayment = NonNullable<TelegramAdSale["payments"]>[number];
type DraftAllocations = NonNullable<PaymentDraft["allocations"]>;
type SentAllocations = Array<{ placementId: string; amount: number }>;

export function normalizedPaymentAllocations(payment: PaymentDraft) {
  return (payment.allocations ?? []).map(({ placementId, amount }) => ({ placementId, amount: toNumber(amount) })).filter(({ amount }) => amount > 0);
}

export function equalPaymentAllocations(payment: PaymentDraft, original: StoredPayment) {
  const allocations = normalizedPaymentAllocations(payment), prior = original.allocations ?? [];
  return allocations.length === prior.length && allocations.every((value) =>
    prior.some((entry) => entry.telegramAdSalePlacementId === value.placementId && toNumber(entry.amount) === value.amount));
}

/**
 * The price the server holds after the API saves placements: a changed draft is
 * sent as a JSON number; an unchanged one may or may not be resent with the
 * placement, so the lower of the stored and sent values.
 */
function priceAfterSave(stored: string | number, drafted: string | undefined): bigint {
  if (drafted === undefined) return dec(stored);
  return sent(drafted) === sent(stored) ? min(dec(stored), sent(stored)) : sent(drafted);
}

/** What the server keeps of a payment's sent shares: one that echoes the stored share stays the stored Decimal. */
function keptShares(stored: StoredPayment | undefined, allocations: SentAllocations): Map<string, bigint> {
  const prior = new Map((stored?.allocations ?? []).map((allocation) => [allocation.telegramAdSalePlacementId, allocation.amount]));
  return new Map(allocations.map((allocation) => [allocation.placementId, kept(prior.get(allocation.placementId), allocation.amount)]));
}

/** Mirrors the server: the shares it keeps, summed exactly, exceed the amount it keeps. */
export function allocationsExceedAmount(stored: StoredPayment | undefined, amount: number, allocations: SentAllocations): boolean {
  return sum([...keptShares(stored, allocations).values()]) > kept(stored?.amount, amount);
}

/** Mirrors the server: a value it would keep has more than 30 digits after the decimal point (DECIMAL(65,30)). */
export function finerThanMoneyColumn(stored: StoredPayment | undefined, amount: number, allocations: SentAllocations): boolean {
  return ![kept(stored?.amount, amount), ...keptShares(stored, allocations).values()].every(fitsMoneyColumn);
}

/** Mirrors the server's check when a funded placement's price changes: active allocations, summed exactly, exceed the new price. */
export function priceBelowAllocations(sale: TelegramAdSale, placementId: string, price: string | number): boolean {
  const funded = (sale.payments ?? [])
    .filter((payment) => payment.status === "ACTIVE")
    .flatMap((payment) => payment.allocations ?? [])
    .filter((allocation) => allocation.telegramAdSalePlacementId === placementId)
    .map((allocation) => dec(allocation.amount));
  return sum(funded) > dec(price);
}

/**
 * Keeps a stored deal payment's per-placement (per-channel) allocations valid
 * for an edited amount. Only the change of the amount is redistributed: stored
 * shares stay exactly as they are unless they absorb that change, and the
 * payment's unallocated cash (amount minus shares, however small) stays
 * unallocated. A payment without shares stays without them. So:
 * - a lower amount trims the change from the last placements first;
 * - a higher amount fills free capacity of placements that can still recognize
 *   revenue, in placement order (the same order used when a payment is
 *   registered); what does not fit stays unallocated.
 * Totals are exact, as the server compares them. A changed share is cut to the
 * digits a JSON number carries (what is cut stays unallocated); a share the
 * server would read as an echo of its stored value keeps that stored value. The
 * API saves placements first, so drafted prices apply. Other payments are saved
 * one by one, so each holds the larger of its stored and drafted share.
 * Returns null when the payment is not stored yet.
 */
export function followPaymentAmount(
  sale: TelegramAdSale,
  paymentId: string,
  amount: string | number,
  drafts: { payments?: PaymentDraft[]; agreedPrices?: Map<string, string> } = {},
): DraftAllocations | null {
  const original = sale.payments?.find((payment) => payment.id === paymentId);
  if (!original) return null;
  const stored = (original.allocations ?? []).map((allocation) => ({ placementId: allocation.telegramAdSalePlacementId, amount: String(allocation.amount) }));
  const requested = sent(amount);
  // An unchanged amount, or a payment never attributed to placements, keeps its shares as they are.
  if (requested === sent(original.amount) || !stored.some((allocation) => dec(allocation.amount) > ZERO)) {
    return stored.filter((allocation) => dec(allocation.amount) > ZERO);
  }

  const order = new Map(sale.placements.map((placement, index) => [placement.id, index]));
  const byOrder = (a: { placementId: string }, b: { placementId: string }) => (order.get(a.placementId) ?? 0) - (order.get(b.placementId) ?? 0);
  const next = stored
    .map((allocation) => ({ placementId: allocation.placementId, value: dec(allocation.amount), before: dec(allocation.amount) }))
    .filter((allocation) => allocation.value > ZERO)
    .sort(byOrder);
  const allocated = sum(next.map((allocation) => allocation.value));
  const unallocated = max(ZERO, dec(original.amount) - sum(stored.map((allocation) => dec(allocation.amount))));
  const target = max(ZERO, requested - unallocated);

  const others = new Map<string, bigint[]>();
  const mismatched = new Set<string>();
  for (const payment of sale.payments ?? []) {
    if (payment.id === paymentId || payment.status !== "ACTIVE") continue;
    const draft = drafts.payments?.find((item) => item.id === payment.id);
    const held = new Map<string, bigint>();
    for (const allocation of payment.allocations ?? []) {
      // The server rejects a placement that another active payment funded in a different currency.
      if (allocation.currency !== sale.settlementCurrency) mismatched.add(allocation.telegramAdSalePlacementId);
      held.set(allocation.telegramAdSalePlacementId, dec(allocation.amount));
    }
    const drafted = keptShares(payment, (draft?.allocations ?? []).map((allocation) => ({ placementId: allocation.placementId, amount: Number(allocation.amount) })));
    for (const [placementId, value] of drafted) held.set(placementId, max(held.get(placementId) ?? ZERO, value));
    for (const [placementId, value] of held) others.set(placementId, [...(others.get(placementId) ?? []), value]);
  }
  /** Free capacity the server accepts on this placement next to the other payments. */
  const room = (placementId: string, own: bigint) => {
    const placement = sale.placements.find((item) => item.id === placementId);
    if (!placement || placement.currency !== sale.settlementCurrency || mismatched.has(placementId)) return ZERO;
    if (!placement.publishedAt && ["CANCELLED", "MISSED"].includes(placement.status)) return ZERO;
    const price = priceAfterSave(placement.agreedPrice, drafts.agreedPrices?.get(placement.id));
    return max(ZERO, price - sum(others.get(placementId) ?? []) - own);
  };

  if (target < allocated) {
    let excess = allocated - target;
    for (let index = next.length - 1; index >= 0 && excess > ZERO; index--) {
      const cut = min(next[index].value, excess);
      next[index].value -= cut;
      excess -= cut;
    }
  } else if (target > allocated) {
    let remaining = target - allocated;
    for (const placement of sale.placements) {
      if (remaining <= ZERO) break;
      const existing = next.find((item) => item.placementId === placement.id);
      const fill = min(remaining, room(placement.id, existing?.value ?? ZERO));
      if (fill <= ZERO) continue;
      if (existing) existing.value += fill;
      else next.push({ placementId: placement.id, value: fill, before: ZERO });
      remaining -= fill;
    }
  }
  // Each share the server keeps ends at or below its exact value above, so totals stay within the amount and prices.
  for (const allocation of next) {
    if (allocation.value === allocation.before) continue;
    let value = jsonSafeBelow(allocation.value);
    // A raised share cut below its stored value keeps the stored one.
    if (allocation.value > allocation.before && value < allocation.before) value = allocation.before;
    // The server reads a share sent as its stored value's number as the stored Decimal.
    if (allocation.before > ZERO && value === sent(text(allocation.before))) {
      value = allocation.before <= value ? allocation.before : jsonSafeBelow(value - ONE);
    }
    allocation.value = value;
  }
  return next
    .sort(byOrder)
    .filter((allocation) => allocation.value > ZERO)
    .map((allocation) => ({ placementId: allocation.placementId, amount: text(allocation.value) }));
}

/**
 * Mirrors the API's save order (placements first, then payments one by one) and
 * returns the first placement whose agreed price a payment would exceed while
 * the deal's other payments still hold their stored or already saved amounts,
 * summed exactly as the server sums them. Only allocations this edit touches
 * are checked (a changed share, a changed price, or another payment changing
 * its share there): stored records are left to the server, so a time or text
 * edit is never blocked here, even on historical noise such as 1e-18.
 */
export function firstOverbookedPlacement(
  sale: TelegramAdSale,
  paymentsToSave: Array<{ id: string; allocations: SentAllocations }>,
  agreedPrices: Map<string, string>,
): string | null {
  const storedPrice = (placementId: string) => sale.placements.find((placement) => placement.id === placementId)?.agreedPrice ?? 0;
  const price = (placementId: string) => priceAfterSave(storedPrice(placementId), agreedPrices.get(placementId));
  // Legacy free deals (every price zero) may be exempt on the server; the read
  // model does not expose that flag for paid deals, so never block them here.
  if (sale.placements.every((placement) => price(placement.id) <= ZERO)) return null;
  const held = new Map<string, Map<string, bigint>>();
  for (const payment of sale.payments ?? []) {
    if (payment.status !== "ACTIVE") continue;
    held.set(payment.id, new Map((payment.allocations ?? []).map((allocation) => [allocation.telegramAdSalePlacementId, dec(allocation.amount)])));
  }
  const saved = new Map(paymentsToSave.map((payment) => [payment.id, keptShares(sale.payments?.find((item) => item.id === payment.id), payment.allocations)]));
  const touched = new Set(sale.placements.filter((placement) => {
    const drafted = agreedPrices.get(placement.id);
    return drafted !== undefined && sent(drafted) !== sent(placement.agreedPrice);
  }).map((placement) => placement.id));
  for (const [paymentId, after] of saved) {
    const before = held.get(paymentId) ?? new Map<string, bigint>();
    for (const placementId of new Set([...before.keys(), ...after.keys()])) {
      if ((before.get(placementId) ?? ZERO) !== (after.get(placementId) ?? ZERO)) touched.add(placementId);
    }
  }
  for (const [paymentId, after] of saved) {
    for (const [placementId, value] of after) {
      if (!touched.has(placementId)) continue;
      const others: bigint[] = [];
      for (const [id, allocations] of held) if (id !== paymentId) others.push(allocations.get(placementId) ?? ZERO);
      if (sum([...others, value]) > price(placementId)) return placementId;
    }
    held.set(paymentId, after);
  }
  return null;
}
