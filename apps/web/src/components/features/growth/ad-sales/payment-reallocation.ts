import type { TelegramAdSale } from "@telegram-system/shared";
import type { PaymentDraft } from "./ad-sales-sale-detail-editors";
import { ZERO, dec, jsonSafeBelow, max, min, sent, serverSum, serverSumUpperBound, text } from "./payment-money";

/**
 * The price the server holds after the API saves placements: a changed draft is
 * sent as a JSON number; an unchanged one may or may not be resent with the
 * placement, so the lower of the stored and sent values.
 */
function priceAfterSave(stored: string | number, drafted: string | undefined): bigint {
  if (drafted === undefined) return dec(stored);
  return sent(drafted) === sent(stored) ? min(dec(stored), sent(stored)) : sent(drafted);
}

type DraftAllocations = NonNullable<PaymentDraft["allocations"]>;

/** Mirrors the server: the allocations, summed in the order sent, exceed the payment amount. */
export function allocationsExceedAmount(amount: number, allocations: Array<{ amount: number }>): boolean {
  return serverSum(allocations.map((allocation) => dec(allocation.amount))) > dec(amount);
}

/** Mirrors the server's check when a funded placement's price changes: active allocations, summed as the server sums them, exceed the new price. */
export function priceBelowAllocations(sale: TelegramAdSale, placementId: string, price: string | number): boolean {
  const funded = (sale.payments ?? [])
    .filter((payment) => payment.status === "ACTIVE")
    .flatMap((payment) => payment.allocations ?? [])
    .filter((allocation) => allocation.telegramAdSalePlacementId === placementId)
    .map((allocation) => dec(allocation.amount))
    .filter((value) => value > ZERO);
  return serverSum(funded) > dec(price);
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
 * A changed share is cut to the digits a JSON number carries, and the total is
 * kept within the amount as the server sums it (Prisma Decimal); what is cut
 * stays unallocated. The API saves placements first, so drafted prices apply.
 * Other payments are saved one by one, so each holds the larger of its stored
 * and drafted share. Returns null when the payment is not stored yet.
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
  const next = stored
    // This payment's shares are all resent, so they count as the server will read them.
    .map((allocation) => ({ placementId: allocation.placementId, value: sent(allocation.amount), before: sent(allocation.amount) }))
    .filter((allocation) => allocation.value > ZERO)
    .sort((a, b) => (order.get(a.placementId) ?? 0) - (order.get(b.placementId) ?? 0));
  const allocated = next.reduce((sum, allocation) => sum + allocation.value, ZERO);
  const unallocated = max(ZERO, dec(original.amount) - stored.reduce((sum, allocation) => sum + dec(allocation.amount), ZERO));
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
    for (const allocation of draft?.allocations ?? []) {
      held.set(allocation.placementId, max(held.get(allocation.placementId) ?? ZERO, sent(allocation.amount)));
    }
    for (const [placementId, value] of held) others.set(placementId, [...(others.get(placementId) ?? []), value]);
  }
  /** Free capacity the server accepts on this placement next to the other payments, in any order it sums them. */
  const room = (placementId: string, own: bigint) => {
    const placement = sale.placements.find((item) => item.id === placementId);
    if (!placement || placement.currency !== sale.settlementCurrency || mismatched.has(placementId)) return ZERO;
    if (!placement.publishedAt && ["CANCELLED", "MISSED"].includes(placement.status)) return ZERO;
    const price = priceAfterSave(placement.agreedPrice, drafts.agreedPrices?.get(placement.id));
    return max(ZERO, price - serverSumUpperBound(others.get(placementId) ?? []) - own);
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
  next.sort((a, b) => (order.get(a.placementId) ?? 0) - (order.get(b.placementId) ?? 0));
  const changed = next.filter((allocation) => allocation.value !== allocation.before);
  for (const allocation of changed) allocation.value = jsonSafeBelow(allocation.value);
  // The server rounds its running total to 20 significant digits: lower the last changed share until it fits.
  for (let index = changed.length - 1; index >= 0; index--) {
    const over = serverSum(next.map((allocation) => allocation.value)) - requested;
    if (over <= ZERO) break;
    changed[index].value = jsonSafeBelow(max(ZERO, changed[index].value - over));
  }
  return next
    .filter((allocation) => allocation.value > ZERO)
    .map((allocation) => ({ placementId: allocation.placementId, amount: text(allocation.value) }));
}

/**
 * Mirrors the API's save order (placements first, then payments one by one) and
 * returns the first placement whose agreed price a payment would exceed while
 * the deal's other payments still hold their stored or already saved amounts,
 * summed as the server sums them (Prisma Decimal). Only allocations this edit touches are
 * checked (a changed share, a changed price, or another payment changing its
 * share there): stored records are left to the server, so a time or text edit
 * is never blocked here, even on historical noise such as 1e-18.
 */
export function firstOverbookedPlacement(
  sale: TelegramAdSale,
  paymentsToSave: Array<{ id: string; allocations: Array<{ placementId: string; amount: number }> }>,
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
  const touched = new Set(sale.placements.filter((placement) => {
    const drafted = agreedPrices.get(placement.id);
    return drafted !== undefined && sent(drafted) !== sent(placement.agreedPrice);
  }).map((placement) => placement.id));
  for (const payment of paymentsToSave) {
    const before = held.get(payment.id) ?? new Map<string, bigint>();
    const after = new Map(payment.allocations.map((allocation) => [allocation.placementId, dec(allocation.amount)]));
    for (const placementId of new Set([...before.keys(), ...after.keys()])) {
      if ((before.get(placementId) ?? ZERO) !== (after.get(placementId) ?? ZERO)) touched.add(placementId);
    }
  }
  for (const payment of paymentsToSave) {
    for (const allocation of payment.allocations) {
      if (!touched.has(allocation.placementId)) continue;
      const others: bigint[] = [];
      for (const [id, allocations] of held) if (id !== payment.id) others.push(allocations.get(allocation.placementId) ?? ZERO);
      if (serverSum([...others, dec(allocation.amount)]) > price(allocation.placementId)) return allocation.placementId;
    }
    held.set(payment.id, new Map(payment.allocations.map((allocation) => [allocation.placementId, dec(allocation.amount)])));
  }
  return null;
}
