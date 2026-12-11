import { describe, expect, it } from "vitest";
import type { TelegramAdSale } from "@telegram-system/shared";
import { firstOverbookedPlacement, followPaymentAmount } from "./payment-reallocation";
import type { PaymentDraft } from "./ad-sales-sale-detail-editors";

type Allocation = { placement: string; amount: string; currency?: string };

function deal(
  prices: string[],
  payments: Array<{ id: string; amount: string; status?: string; allocations: Allocation[] }>,
  options: { statuses?: Record<string, string>; currency?: string } = {},
) {
  const currency = options.currency ?? "USD";
  return {
    settlementCurrency: currency,
    financeSkipped: false,
    placements: prices.map((agreedPrice, index) => ({
      id: `p${index + 1}`, agreedPrice, currency, status: options.statuses?.[`p${index + 1}`] ?? "RESERVED", publishedAt: null,
    })),
    payments: payments.map((payment) => ({
      id: payment.id,
      amount: payment.amount,
      status: payment.status ?? "ACTIVE",
      allocations: payment.allocations.map(({ placement, amount, currency: allocationCurrency }) => ({
        telegramAdSalePlacementId: placement, amount, currency: allocationCurrency ?? currency,
      })),
    })),
  } as unknown as TelegramAdSale;
}

// Current edit drafts of another payment (only id and allocations matter to the helper).
const draftOf = (id: string, ...entries: Array<[string, string]>) => ({
  payments: [{ id, allocations: entries.map(([placementId, amount]) => ({ placementId, amount })) } as PaymentDraft],
});

const evenThreeChannels = (prices = ["100", "100", "100"]) =>
  deal(prices, [{ id: "pay", amount: "300", allocations: [
    { placement: "p1", amount: "100" }, { placement: "p2", amount: "100" }, { placement: "p3", amount: "100" },
  ] }]);

const sum = (allocations: Array<{ amount: string }>) =>
  allocations.reduce((total, allocation) => total + Math.round(Number(allocation.amount) * 1e6), 0) / 1e6;

describe("followPaymentAmount", () => {
  it("trims a lower amount from the last channels and keeps the rest", () => {
    expect(followPaymentAmount(evenThreeChannels(), "pay", 240)).toEqual([
      { placementId: "p1", amount: "100" },
      { placementId: "p2", amount: "100" },
      { placementId: "p3", amount: "40" },
    ]);
    expect(followPaymentAmount(evenThreeChannels(), "pay", "150.5")).toEqual([
      { placementId: "p1", amount: "100" },
      { placementId: "p2", amount: "50.5" },
    ]);
  });

  it("returns the stored allocations exactly when the amount is unchanged, even if historically overallocated", () => {
    const custom = deal(["100", "100", "100"], [{ id: "pay", amount: "200", allocations: [
      { placement: "p3", amount: "100" }, { placement: "p1", amount: "100" },
    ] }]);
    expect(followPaymentAmount(custom, "pay", "200")).toEqual([
      { placementId: "p3", amount: "100" },
      { placementId: "p1", amount: "100" },
    ]);
    const historical = deal(["100", "100"], [{ id: "pay", amount: "50", allocations: [{ placement: "p1", amount: "70" }] }]);
    expect(followPaymentAmount(historical, "pay", "50", { agreedPrices: new Map([["p2", "80"]]) })).toEqual([
      { placementId: "p1", amount: "70" },
    ]);
  });

  it("extends a fully allocated payment only into free placement capacity", () => {
    expect(followPaymentAmount(evenThreeChannels(["150", "100", "150"]), "pay", 380)).toEqual([
      { placementId: "p1", amount: "150" },
      { placementId: "p2", amount: "100" },
      { placementId: "p3", amount: "130" },
    ]);
    // Capacity is exhausted: the extra cash remains unallocated instead of exceeding agreed prices.
    expect(followPaymentAmount(evenThreeChannels(), "pay", 450)).toEqual([
      { placementId: "p1", amount: "100" },
      { placementId: "p2", amount: "100" },
      { placementId: "p3", amount: "100" },
    ]);
  });

  it("allocates against a price raised in the same edit, because the API saves prices first", () => {
    const twoChannels = deal(["100", "100"], [{ id: "pay", amount: "200", allocations: [
      { placement: "p1", amount: "100" }, { placement: "p2", amount: "100" },
    ] }]);
    expect(followPaymentAmount(twoChannels, "pay", 250, { agreedPrices: new Map([["p1", "150"], ["p2", "100"]]) })).toEqual([
      { placementId: "p1", amount: "150" },
      { placementId: "p2", amount: "100" },
    ]);
    const lowered = deal(["100", "100"], [{ id: "pay", amount: "40", allocations: [{ placement: "p1", amount: "40" }] }]);
    expect(followPaymentAmount(lowered, "pay", 80, { agreedPrices: new Map([["p1", "70"]]) })).toEqual([
      { placementId: "p1", amount: "70" },
      { placementId: "p2", amount: "10" },
    ]);
  });

  it("counts other payments conservatively because payments are saved one by one", () => {
    const twoPayments = deal(["100", "100", "100"], [
      { id: "first", amount: "150", allocations: [{ placement: "p1", amount: "100" }, { placement: "p2", amount: "50" }] },
      { id: "voided", amount: "100", status: "VOIDED", allocations: [{ placement: "p3", amount: "100" }] },
      { id: "pay", amount: "50", allocations: [{ placement: "p3", amount: "50" }] },
    ]);
    expect(followPaymentAmount(twoPayments, "pay", 150)).toEqual([
      { placementId: "p2", amount: "50" },
      { placementId: "p3", amount: "100" },
    ]);
    // The other payment was raised in the same edit and already claims 30 more of p2.
    expect(followPaymentAmount(twoPayments, "pay", 150, draftOf("first", ["p1", "100"], ["p2", "80"]))).toEqual([
      { placementId: "p2", amount: "20" },
      { placementId: "p3", amount: "100" },
    ]);
    // Capacity the other payment releases in the same edit is not reused: it may be saved later.
    expect(followPaymentAmount(twoPayments, "pay", 150, draftOf("first", ["p1", "100"], ["p2", "10"]))).toEqual([
      { placementId: "p2", amount: "50" },
      { placementId: "p3", amount: "100" },
    ]);
  });

  it("redistributes only the change of the amount: unallocated cash stays exactly as it was", () => {
    const partial = deal(["100", "100"], [{ id: "pay", amount: "150", allocations: [{ placement: "p1", amount: "100" }] }]);
    // 50 stays unallocated in both directions.
    expect(followPaymentAmount(partial, "pay", 200)).toEqual([{ placementId: "p1", amount: "100" }, { placementId: "p2", amount: "50" }]);
    expect(followPaymentAmount(partial, "pay", 120)).toEqual([{ placementId: "p1", amount: "70" }]);
    // A remainder of any size is kept, not absorbed: 0.00000000649 after 100000.12350427649 was saved as 100000.12350427
    // (the new share is cut to what JSON carries, so 0.0000000065 stays unallocated, not 1.00000001).
    const remainder = deal(["200000", "1"], [{ id: "pay", amount: "100000.12350427649", allocations: [{ placement: "p1", amount: "100000.12350427" }] }]);
    expect(followPaymentAmount(remainder, "pay", "100001.12350428")).toEqual([{ placementId: "p1", amount: "100001.1235042735" }]);
    // A payment never attributed to placements stays unattributed.
    const none = deal(["100"], [{ id: "pay", amount: "50", allocations: [] }]);
    expect(followPaymentAmount(none, "pay", 80)).toEqual([]);
    expect(followPaymentAmount(partial, "new-payment", 200)).toBeNull();
  });

  it("computes exact decimal shares that never exceed the amount", () => {
    const funded = deal(["0.80", "1"], [
      { id: "a", amount: "0.10", allocations: [{ placement: "p1", amount: "0.10" }] },
      { id: "pay", amount: "0.70", allocations: [{ placement: "p1", amount: "0.70" }] },
    ]);
    expect(followPaymentAmount(funded, "pay", "0.9")).toEqual([
      { placementId: "p1", amount: "0.7" },
      { placementId: "p2", amount: "0.2" },
    ]);
    const shares = followPaymentAmount(evenThreeChannels(["100", "150", "100"]), "pay", "200.005")!;
    expect(shares).toEqual([
      { placementId: "p1", amount: "100" },
      { placementId: "p2", amount: "100" },
      { placementId: "p3", amount: "0.005" },
    ]);
    expect(sum(shares)).toBe(200.005);
    const large = deal(["5000000000", "1"], [{ id: "pay", amount: "4294967297", allocations: [
      { placement: "p1", amount: "4294967296.99" }, { placement: "p2", amount: "0.01" },
    ] }]);
    expect(followPaymentAmount(large, "pay", "4294967296.000011")).toEqual([{ placementId: "p1", amount: "4294967296.000011" }]);
    const yen = deal(["100", "100"], [{ id: "pay", amount: "200", allocations: [
      { placement: "p1", amount: "100" }, { placement: "p2", amount: "100" },
    ] }], { currency: "JPY" });
    expect(followPaymentAmount(yen, "pay", "150.5")).toEqual([
      { placementId: "p1", amount: "100" },
      { placementId: "p2", amount: "50.5" },
    ]);
  });

  it("keeps every existing share, fractions included, when the amount rises", () => {
    const fractional = deal(["100.009", "200"], [{ id: "pay", amount: "200.009", allocations: [
      { placement: "p1", amount: "100.009" }, { placement: "p2", amount: "100" },
    ] }]);
    expect(followPaymentAmount(fractional, "pay", "250.009")).toEqual([
      { placementId: "p1", amount: "100.009" },
      { placementId: "p2", amount: "150" },
    ]);
  });

  it("keeps a sub-unit part of a lowered amount on a placement that has room", () => {
    const twoChannels = deal(["100", "100"], [{ id: "pay", amount: "200", allocations: [
      { placement: "p1", amount: "100" }, { placement: "p2", amount: "100" },
    ] }]);
    expect(followPaymentAmount(twoChannels, "pay", "100.005")).toEqual([
      { placementId: "p1", amount: "100" },
      { placementId: "p2", amount: "0.005" },
    ]);
  });

  it("keeps stored shares as they are, however fine, and cuts only a changed share to what JSON carries", () => {
    const exact = (amounts: Array<{ amount: string }>) => amounts.every(({ amount }) => String(Number(amount)) === amount);
    // 99999.61350427649 would arrive as 99999.6135042765: it is cut to 99999.6135042764, the 9e-11 stays unallocated.
    const roomy = deal(["0.01", "200000", "1"], [{ id: "pay", amount: "100.5", allocations: [
      { placement: "p1", amount: "0.01" }, { placement: "p2", amount: "99.99" }, { placement: "p3", amount: "0.5" },
    ] }], { currency: "UAH" });
    const shares = followPaymentAmount(roomy, "pay", 100000.12350427649)!;
    expect(shares).toEqual([
      { placementId: "p1", amount: "0.01" },
      { placementId: "p2", amount: "99999.6135042764" },
      { placementId: "p3", amount: "0.5" },
    ]);
    expect(exact(shares)).toBe(true);
    // Stored float noise is kept; the changed share leaves room for the server's rounding of the total.
    const noisy = deal(["100", "1", "1", "1"], [{ id: "pay", amount: "99.03", allocations: [
      { placement: "p1", amount: "99" }, { placement: "p2", amount: "0.010000000000000005" },
      { placement: "p3", amount: "0.010000000000000005" }, { placement: "p4", amount: "0.00999999999999999" },
    ] }], { currency: "UAH" });
    expect(followPaymentAmount(noisy, "pay", "100.03")).toEqual([
      { placementId: "p1", amount: "99.99999999999999" },
      { placementId: "p2", amount: "0.010000000000000005" },
      { placementId: "p3", amount: "0.010000000000000005" },
      { placementId: "p4", amount: "0.00999999999999999" },
    ]);
  });

  it("counts another payment's share of 5e-25 instead of reading it as zero", () => {
    const thin = deal(["0.00000001", "99.99999999"], [
      { id: "other", amount: "5e-25", allocations: [{ placement: "p1", amount: "0.0000000000000000000000005" }] },
      { id: "pay", amount: "99.99999999", allocations: [{ placement: "p2", amount: "99.99999999" }] },
    ]);
    expect(followPaymentAmount(thin, "pay", "100")).toEqual([
      { placementId: "p1", amount: "0.000000009999999999999999" },
      { placementId: "p2", amount: "99.99999999" },
    ]);
  });

  it("keeps the shares of a paid legacy free deal (all prices zero) when its amount changes", () => {
    const legacy = deal(["0", "0"], [{ id: "pay", amount: "10", allocations: [{ placement: "p1", amount: "6" }, { placement: "p2", amount: "4" }] }]);
    expect(followPaymentAmount(legacy, "pay", "8")).toEqual([
      { placementId: "p1", amount: "6" },
      { placementId: "p2", amount: "2" },
    ]);
  });

  it("skips placements that cannot recognize revenue or carry another payment's foreign currency", () => {
    const mixed = deal(["100", "100", "100", "100"], [
      { id: "eur", amount: "10", allocations: [{ placement: "p2", amount: "10", currency: "EUR" }] },
      { id: "pay", amount: "100", allocations: [{ placement: "p4", amount: "100" }] },
    ], { statuses: { p1: "CANCELLED" } });
    expect(followPaymentAmount(mixed, "pay", 150)).toEqual([
      { placementId: "p3", amount: "50" },
      { placementId: "p4", amount: "100" },
    ]);
  });
});

describe("firstOverbookedPlacement", () => {
  const twoPayments = () => deal(["100", "100"], [
    { id: "first", amount: "50", allocations: [{ placement: "p1", amount: "50" }] },
    { id: "second", amount: "40", allocations: [{ placement: "p2", amount: "40" }] },
  ]);
  const prices = new Map([["p1", "100"], ["p2", "100"]]);

  it("flags a manual move that only fits after an earlier payment would already be saved", () => {
    expect(firstOverbookedPlacement(twoPayments(), [
      { id: "first", allocations: [{ placementId: "p1", amount: 90 }] },
      { id: "second", allocations: [{ placementId: "p1", amount: 40 }] },
    ], prices)).toBe("p1");
  });

  it("accepts edits that are valid in the API's save order", () => {
    expect(firstOverbookedPlacement(twoPayments(), [
      { id: "first", allocations: [{ placementId: "p1", amount: 60 }] },
      { id: "second", allocations: [{ placementId: "p1", amount: 40 }] },
    ], prices)).toBeNull();
    expect(firstOverbookedPlacement(twoPayments(), [
      { id: "first", allocations: [{ placementId: "p2", amount: 50 }] },
      { id: "second", allocations: [{ placementId: "p1", amount: 40 }] },
    ], prices)).toBeNull();
    expect(firstOverbookedPlacement(twoPayments(), [
      { id: "second", allocations: [{ placementId: "p1", amount: 60 }] },
      { id: "first", allocations: [{ placementId: "p2", amount: 50 }] },
    ], prices)).toBe("p1");
  });

  it("checks a lowered drafted price", () => {
    expect(firstOverbookedPlacement(twoPayments(), [
      { id: "first", allocations: [{ placementId: "p1", amount: 50 }] },
    ], new Map([["p1", "40"], ["p2", "100"]]))).toBe("p1");
  });

  it("never blocks a paid legacy deal with zero prices (the read model hides financeSkipped)", () => {
    const legacy = deal(["0", "0"], [{ id: "pay", amount: "10", allocations: [{ placement: "p1", amount: "10" }] }]);
    expect(firstOverbookedPlacement(legacy, [{ id: "pay", allocations: [{ placementId: "p1", amount: 10 }] }], new Map())).toBeNull();
  });

  it("does not block time or text edits on historically overallocated records", () => {
    const over = deal(["100"], [
      { id: "a", amount: "80", allocations: [{ placement: "p1", amount: "80" }] },
      { id: "b", amount: "40", allocations: [{ placement: "p1", amount: "40" }] },
    ]);
    // Same shares and prices: only a time or text change is saved.
    expect(firstOverbookedPlacement(over, [{ id: "b", allocations: [{ placementId: "p1", amount: 40 }] }], new Map([["p1", "100"]]))).toBeNull();
    // A share this edit changes is still checked.
    expect(firstOverbookedPlacement(over, [{ id: "b", allocations: [{ placementId: "p1", amount: 30 }] }], new Map([["p1", "100"]]))).toBe("p1");
  });
});
