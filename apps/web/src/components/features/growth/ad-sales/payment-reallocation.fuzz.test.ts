import { describe, expect, it } from "vitest";
import type { TelegramAdSale } from "@telegram-system/shared";
// The API's real allocation validator, Decimal and exact sum.
import { decimal, exactSum, keptByServer, validatePaymentAllocations } from "./payment-server.test-support";
import { autoAllocatePayment } from "@/lib/features/growth/telegram-ad-sales";
import { fitsMoneyColumn, sent } from "@/lib/features/growth/payment-money";
import { allocationsExceedAmount, finerThanMoneyColumn, firstOverbookedPlacement, followPaymentAmount, priceBelowAllocations } from "./payment-reallocation";

// Deterministic seeds. CI runs 2,000 deals per property; FUZZ_FULL=1 runs 10,000.
const FULL = process.env.FUZZ_FULL === "1";
const CASES = FULL ? 10_000 : 2_000;
const REMAINDER_DEALS = FULL ? 2_000 : 500;
const FUZZ_TIMEOUT = 60_000;
type Allocation = { placementId: string; amount: number };

function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (limit: number) => Math.floor(next() * limit);
  /** 0..1e9 with 0–10 decimals, as the JSON number a client would send. */
  const amount = () => {
    const decimals = int(11);
    const fraction = decimals ? `.${Array.from({ length: decimals }, () => int(10)).join("")}` : "";
    return Number(`${int(10 ** int(10))}${fraction}`);
  };
  /** Float noise left by older arithmetic, or a historically thin share such as 1e-18 or 5e-25. */
  const odd = (value: number) => {
    const roll = next();
    if (roll < 0.15) return value + amount() * 1e-12 - amount() * 1e-12;
    if (roll < 0.3) return (1 + int(9)) * 10 ** -(9 + int(22));
    return value;
  };
  return { next, int, amount, odd };
}

/** The server on save: placements (prices) first, then the payment (a stored one with echoes resolved), exactly summed. */
function server(sale: TelegramAdSale, drafted: Map<string, string>, paymentId: string, amount: number, allocations: Allocation[]) {
  const stored = (placementId: string) => (sale.payments ?? []).flatMap((payment) => (payment.allocations ?? [])
    .filter((allocation) => allocation.telegramAdSalePlacementId === placementId)
    .map((allocation) => ({ telegramAdSalePaymentId: payment.id, amount: decimal(allocation.amount), currency: allocation.currency, payment: { status: payment.status } })));
  for (const [placementId, price] of drafted) {
    const funded = stored(placementId).filter((allocation) => allocation.amount.gt(0));
    if (funded.length && exactSum(funded.map((allocation) => allocation.amount)).gt(price)) return "price rejected";
  }
  const kept = keptByServer(sale.payments?.find((item) => item.id === paymentId), amount, allocations);
  const placements = sale.placements.map((placement) => ({
    id: placement.id, telegramChannelId: placement.id, status: placement.status, publishedAt: null,
    agreedPrice: decimal(drafted.get(placement.id) ?? placement.agreedPrice), currency: placement.currency,
    paymentAllocations: stored(placement.id),
  }));
  // A paid deal with every price zero is the legacy free deal the server exempts (financeSkipped).
  const legacyFree = placements.every((placement) => placement.agreedPrice.lte(0));
  try {
    validatePaymentAllocations(kept.amount, kept.allocations, placements, legacyFree, sale.settlementCurrency, paymentId);
    return "accepted";
  } catch (error) {
    return (error as Error).message;
  }
}

const viaJson = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const toPayload = (shares: Array<{ placementId: string; amount: string }>): Allocation[] =>
  viaJson(shares.map((share) => ({ placementId: share.placementId, amount: Number(share.amount) })).filter((share) => share.amount > 0));
const storedShares = (sale: TelegramAdSale, id: string): Allocation[] => (sale.payments!.find((payment) => payment.id === id)!.allocations ?? [])
  .map((allocation) => ({ placementId: allocation.telegramAdSalePlacementId, amount: Number(allocation.amount) }));

/** A deal the server accepted when it was saved (stored data always passed validation). */
function buildDeal(random: ReturnType<typeof generator>): TelegramAdSale | null {
  const currency = ["JPY", "UAH", "USD"][random.int(3)];
  const count = 1 + random.int(6);
  const prices = Array.from({ length: count }, () => (random.next() < 0.1 ? 0 : random.amount()));
  const other = prices.map((price) => (random.next() < 0.5 ? 0 : Math.min(price, random.odd(random.amount()))));
  const own = prices.map((price, index) => (random.next() < 0.3 ? 0 : Math.max(0, Math.min(random.odd(price - other[index]), random.amount()))));
  const ownTotal = own.reduce((sum, value) => sum + value, 0);
  const storedAmount = random.next() < 0.6 ? ownTotal : ownTotal + (random.next() < 0.5 ? random.amount() : random.odd(0));
  // The server stores Decimal results to 20 digits (e.g. a split of 200/3), which JSON numbers cannot carry.
  const otherText = other.map((value) => (value > 0 && random.next() < 0.3 ? decimal(value).times(2).div(3).toString() : String(value)));
  const allocations = (shares: string[]) => shares
    .map((share, index) => ({ telegramAdSalePlacementId: `p${index}`, amount: share, currency }))
    .filter((allocation) => decimal(allocation.amount).gt(0));
  const otherAllocations = allocations(otherText);
  const sale = {
    settlementCurrency: currency,
    financeSkipped: false,
    placements: prices.map((price, index) => ({ id: `p${index}`, agreedPrice: String(price), currency, status: "RESERVED", publishedAt: null })),
    payments: [
      ...(otherAllocations.length ? [{ id: "other", amount: otherText.reduce((sum, value) => sum.plus(value), decimal(0)).toString(), status: "ACTIVE", allocations: otherAllocations }] : []),
      { id: "pay", amount: String(storedAmount), status: "ACTIVE", allocations: allocations(own.map(String)) },
    ],
  } as unknown as TelegramAdSale;
  const valid = (sale.payments ?? []).every((payment) => server(sale, new Map(), payment.id, Number(payment.amount), storedShares(sale, payment.id)) === "accepted");
  return valid ? sale : null;
}

describe("payment allocations against the real server validator", () => {
  it("regression: another payment's stored 5e-25 is counted (99.99999999 -> 100 with a price edit)", () => {
    const sale = {
      settlementCurrency: "UAH", financeSkipped: false,
      placements: [["a", "0.00000001"], ["b", "99.99999999"], ["c", "5"]].map(([id, agreedPrice]) => ({ id, agreedPrice, currency: "UAH", status: "RESERVED", publishedAt: null })),
      payments: [
        { id: "other", amount: "5e-25", status: "ACTIVE", allocations: [{ telegramAdSalePlacementId: "a", amount: "0.0000000000000000000000005", currency: "UAH" }] },
        { id: "pay", amount: "99.99999999", status: "ACTIVE", allocations: [{ telegramAdSalePlacementId: "b", amount: "99.99999999", currency: "UAH" }] },
      ],
    } as unknown as TelegramAdSale;
    const drafted = new Map([["c", "6"]]);
    const allocations = toPayload(followPaymentAmount(sale, "pay", 100, { agreedPrices: drafted })!);
    expect(server(sale, drafted, "pay", 100, allocations)).toBe("accepted");
    expect(firstOverbookedPlacement(sale, [{ id: "pay", allocations }], drafted)).toBeNull();
  });

  it("regression: another payment's full-precision share from the API is read exactly (200/3 and 1500)", () => {
    // The checkout payment of 1500 was split by the server: B holds 1500 - 66.66666666666667 to 20 digits.
    const sale = {
      settlementCurrency: "UAH", financeSkipped: false,
      placements: [["a", "66.66666666666667"], ["b", "1500"]].map(([id, agreedPrice]) => ({ id, agreedPrice, currency: "UAH", status: "RESERVED", publishedAt: null })),
      payments: [
        { id: "checkout", amount: "1500", status: "ACTIVE", allocations: [
          { telegramAdSalePlacementId: "a", amount: "66.66666666666667", currency: "UAH" },
          { telegramAdSalePlacementId: "b", amount: "1433.33333333333333", currency: "UAH" },
        ] },
        { id: "pay", amount: "10", status: "ACTIVE", allocations: [{ telegramAdSalePlacementId: "b", amount: "10", currency: "UAH" }] },
      ],
    } as unknown as TelegramAdSale;
    const shares = followPaymentAmount(sale, "pay", 100)!;
    const allocations = toPayload(shares);
    expect(server(sale, new Map(), "pay", 100, allocations)).toBe("accepted");
    expect(firstOverbookedPlacement(sale, [{ id: "pay", allocations }], new Map())).toBeNull();
    expect(allocations).toEqual([{ placementId: "b", amount: 66.66666666666667 }]);
    // Typed by hand, the old fill is caught before the server rejects it.
    const overfilled = [{ placementId: "b", amount: 66.6666666666667 }];
    expect(server(sale, new Map(), "pay", 100, overfilled)).not.toBe("accepted");
    expect(firstOverbookedPlacement(sale, [{ id: "pay", allocations: overfilled }], new Map())).toBe("b");
  });

  it("regression: a price change is judged on the exact sum of [100, 1e-18]", () => {
    const sale = {
      settlementCurrency: "UAH", financeSkipped: false,
      placements: [{ id: "a", agreedPrice: "101", currency: "UAH", status: "RESERVED", publishedAt: null }],
      payments: [
        { id: "one", amount: "100", status: "ACTIVE", allocations: [{ telegramAdSalePlacementId: "a", amount: "100", currency: "UAH" }] },
        { id: "two", amount: "1e-18", status: "ACTIVE", allocations: [{ telegramAdSalePlacementId: "a", amount: "0.000000000000000001", currency: "UAH" }] },
      ],
    } as unknown as TelegramAdSale;
    expect(server(sale, new Map([["a", "100"]]), "two", 1e-18, [{ placementId: "a", amount: 1e-18 }])).toBe("price rejected");
    expect(priceBelowAllocations(sale, "a", "100")).toBe(true);
    expect(server(sale, new Map([["a", "100.000000000000000001"]]), "two", 1e-18, [{ placementId: "a", amount: 1e-18 }])).toBe("accepted");
    expect(priceBelowAllocations(sale, "a", "100.000000000000000001")).toBe(false);
  });

  it(`never sends what the server rejects across repeated edits: ${CASES} deals`, () => {
    const random = generator(20261210);
    let edits = 0;
    for (let index = 0; index < CASES; index++) {
      let sale = buildDeal(random);
      if (!sale) continue;
      const drafted = new Map<string, string>();
      if (random.next() < 0.3) {
        const target = random.int(sale.placements.length);
        drafted.set(`p${target}`, String(random.next() < 0.5 ? random.amount() : Number(sale.placements[target].agreedPrice) + random.amount()));
      }
      if ([...drafted].some(([placementId, price]) => priceBelowAllocations(sale!, placementId, price))) {
        // The client blocks this price before saving anything; the server agrees.
        expect(server(sale, drafted, "pay", 1, [])).toBe("price rejected");
        continue;
      }
      // Up to three saved edits in a row on the same payment.
      for (let round = 0; round < 3; round++) {
        const payment = sale.payments!.find((item) => item.id === "pay")!;
        const amount = random.next() < 0.5 ? random.amount() : random.odd(Number(payment.amount) + random.amount() - random.amount());
        if (!(amount > 0) || amount >= 1e15) break;
        if (!fitsMoneyColumn(sent(amount))) {
          // An amount finer than the money column is blocked on both sides.
          expect(server(sale, drafted, "pay", amount, []), String(amount)).not.toBe("accepted");
          break;
        }
        const allocations = toPayload(followPaymentAmount(sale, "pay", amount, { agreedPrices: drafted })!);
        const context = JSON.stringify({ index, round, sale, drafted: [...drafted], amount, allocations });
        expect(server(sale, drafted, "pay", amount, allocations), context).toBe("accepted");
        expect(allocationsExceedAmount(payment, amount, allocations), context).toBe(false);
        expect(firstOverbookedPlacement(sale, [{ id: "pay", allocations }], drafted), context).toBeNull();
        edits++;
        sale = {
          ...sale,
          placements: sale.placements.map((placement) => ({ ...placement, agreedPrice: drafted.get(placement.id) ?? placement.agreedPrice })),
          payments: sale.payments!.map((item) => item.id !== "pay" ? item : {
            ...item, amount: String(amount),
            allocations: allocations.map((share) => ({ telegramAdSalePlacementId: share.placementId, amount: String(share.amount), currency: sale!.settlementCurrency })),
          }),
        } as TelegramAdSale;
        drafted.clear();
      }
    }
    expect(edits).toBeGreaterThan(CASES);
  }, FUZZ_TIMEOUT);

  it(`keeps unallocated cash as it was across 5 edits of ${REMAINDER_DEALS} deals with free capacity`, () => {
    const random = generator(7);
    // Cash is reported exactly (Postgres numeric), so this property sums without the 20-digit rounding.
    type DecimalClass = { clone(config: { precision: number }): new (value: number | string) => ReturnType<typeof decimal> };
    const Exact = (decimal(0).constructor as unknown as DecimalClass).clone({ precision: 1000 });
    const exact = (value: number | string) => new Exact(value);
    const sum = (shares: Allocation[]) => shares.reduce((total, share) => total.plus(share.amount), exact(0));
    for (let index = 0; index < REMAINDER_DEALS; index++) {
      const count = 1 + random.int(6);
      // Stored values fit DECIMAL(65,30).
      const shares = Array.from({ length: count }, () => random.odd(random.amount())).filter((share) => share > 0 && fitsMoneyColumn(sent(share)));
      if (!shares.length) continue;
      let amount = Number(sum(shares.map((share) => ({ placementId: "", amount: share }))).plus(random.next() < 0.5 ? 0 : random.odd(0)).toString());
      if (!fitsMoneyColumn(sent(amount))) continue;
      let sale = {
        settlementCurrency: "UAH", financeSkipped: false,
        placements: Array.from({ length: count }, (_, placement) => ({ id: `p${placement}`, agreedPrice: "1000000000000", currency: "UAH", status: "RESERVED", publishedAt: null })),
        payments: [{ id: "pay", amount: String(amount), status: "ACTIVE", allocations: shares.map((share, placement) => ({ telegramAdSalePlacementId: `p${placement}`, amount: String(share), currency: "UAH" })) }],
      } as unknown as TelegramAdSale;
      // Shares above the amount (historical float sums) mean nothing is unallocated.
      const start = exact(amount).minus(sum(storedShares(sale, "pay")));
      let unallocated = start.lt(0) ? exact(0) : start;
      for (let round = 0; round < 5; round++) {
        const next = random.amount() + 1;
        const allocations = toPayload(followPaymentAmount(sale, "pay", next)!);
        const context = JSON.stringify({ index, round, sale, next, allocations });
        expect(server(sale, new Map(), "pay", next, allocations), context).toBe("accepted");
        const after = exact(next).minus(sum(allocations));
        // Kept exactly, up to what a JSON number cannot carry; lowering below it can only shrink it.
        expect(after.lte(unallocated.plus(exact(next).times(1e-14))), context).toBe(true);
        unallocated = after;
        amount = next;
        sale = { ...sale, payments: [{ ...sale.payments![0], amount: String(amount),
          allocations: allocations.map((share) => ({ telegramAdSalePlacementId: share.placementId, amount: String(share.amount), currency: "UAH" })) }] } as TelegramAdSale;
      }
    }
  }, FUZZ_TIMEOUT);

  it(`accepts exactly what the server accepts when shares are typed by hand: ${CASES} deals`, () => {
    const random = generator(42);
    let checked = 0;
    for (let index = 0; index < CASES; index++) {
      const sale = buildDeal(random);
      if (!sale) continue;
      const amount = random.amount();
      if (!(amount > 0)) continue;
      const allocations = viaJson(sale.placements
        .map((placement) => ({ placementId: placement.id, amount: random.next() < 0.4 ? 0 : random.odd(Math.min(Number(placement.agreedPrice), random.amount())) }))
        .filter((share) => share.amount > 0));
      const stored = sale.payments!.find((payment) => payment.id === "pay");
      const clientAccepts = !finerThanMoneyColumn(stored, amount, allocations) && !allocationsExceedAmount(stored, amount, allocations) && firstOverbookedPlacement(sale, [{ id: "pay", allocations }], new Map()) === null;
      const serverAccepts = server(sale, new Map(), "pay", amount, allocations) === "accepted";
      // Nothing through that the server rejects, and nothing blocked that it accepts.
      expect(clientAccepts, JSON.stringify({ index, sale, amount, allocations })).toBe(serverAccepts);
      if (clientAccepts) checked++;
    }
    expect(checked).toBeGreaterThan(CASES / 10);
  }, FUZZ_TIMEOUT);
});

describe("a deal priced [4e-19, 100] paid 100, against the real server validator", () => {
  const prices = ["0.0000000000000000004", "100"];
  const deal = (payments: unknown[] = []) => ({
    settlementCurrency: "USD", financeSkipped: false,
    placements: prices.map((agreedPrice, index) => ({ id: `p${index}`, agreedPrice, currency: "USD", status: "RESERVED", publishedAt: null })),
    payments,
  }) as unknown as TelegramAdSale;
  // What the checkout (#37) stores for this deal: the exact split of 100.
  const checkout = { id: "checkout", amount: "100", status: "ACTIVE", allocations: [
    { telegramAdSalePlacementId: "p0", amount: "0.0000000000000000004", currency: "USD" },
    { telegramAdSalePlacementId: "p1", amount: "99.9999999999999999996", currency: "USD" },
  ] };

  it("Register Payment sends shares the server accepts, and the client does not block them", () => {
    const split = autoAllocatePayment({ amount: 100, placements: prices.map((agreedPrice, index) => ({ id: `p${index}`, agreedPrice, paidAllocatedAmount: "0" })) });
    const allocations = viaJson(split.allocations);
    expect(allocations).toEqual([{ placementId: "p0", amount: 4e-19 }, { placementId: "p1", amount: 99.99999999999999 }]);
    expect(split.unallocatedAmount).toBe("0.0000000000000099996");
    expect(server(deal(), new Map(), "new", 100, allocations)).toBe("accepted");
    expect(allocationsExceedAmount(undefined, 100, allocations)).toBe(false);
    expect(firstOverbookedPlacement(deal(), [{ id: "new", allocations }], new Map())).toBeNull();
    // The reverse order fills the 100 placement first and is accepted too.
    const reversed = viaJson(autoAllocatePayment({ amount: 100, placements: [...prices].reverse().map((agreedPrice, index) => ({ id: `p${1 - index}`, agreedPrice, paidAllocatedAmount: "0" })) }).allocations);
    expect(reversed).toEqual([{ placementId: "p1", amount: 100 }]);
    expect(server(deal(), new Map(), "new", 100, reversed)).toBe("accepted");
  });

  it("blocks shares finer than DECIMAL(65,30), which the server rejects though their exact total fits", () => {
    const finer = [99, 0.99999999999999, 9.9999999999999e-15, 9e-29, 9e-30, 5e-31, 5e-31];
    const sale = { ...deal(), placements: finer.map((_, index) => ({ id: `p${index}`, agreedPrice: "100", currency: "USD", status: "RESERVED", publishedAt: null })) } as unknown as TelegramAdSale;
    for (const shares of [finer, [...finer].reverse()]) {
      const typed = shares.map((amount, index) => ({ placementId: `p${index}`, amount }));
      expect(server(sale, new Map(), "new", 100, typed)).toBe("Amounts can have at most 30 digits after the decimal point");
      expect(allocationsExceedAmount(undefined, 100, typed)).toBe(false);
      expect(finerThanMoneyColumn(undefined, 100, typed)).toBe(true);
    }
    const fitting = [...finer.slice(0, 5), 1e-30].map((amount, index) => ({ placementId: `p${index}`, amount }));
    expect(server(sale, new Map(), "new", 100, fitting)).toBe("accepted");
    expect(finerThanMoneyColumn(undefined, 100, fitting)).toBe(false);
  });

  it("blocks only what the server rejects: [4e-19, 100] typed for a new payment of 100", () => {
    const typed = [{ placementId: "p0", amount: 4e-19 }, { placementId: "p1", amount: 100 }];
    expect(server(deal(), new Map(), "new", 100, typed)).toBe("Allocation total cannot exceed payment amount");
    expect(allocationsExceedAmount(undefined, 100, typed)).toBe(true);
  });

  it("an edit of the checkout payment resends [4e-19, 100], which the server reads as its stored split", () => {
    const sale = deal([checkout]);
    const unchanged = toPayload(followPaymentAmount(sale, "checkout", 100)!);
    expect(unchanged).toEqual([{ placementId: "p0", amount: 4e-19 }, { placementId: "p1", amount: 100 }]);
    expect(server(sale, new Map(), "checkout", 100, unchanged)).toBe("accepted");
    expect(allocationsExceedAmount(checkout as never, 100, unchanged)).toBe(false);
    expect(firstOverbookedPlacement(sale, [{ id: "checkout", allocations: unchanged }], new Map())).toBeNull();
    // A lower amount trims the last share to a JSON-safe value the server accepts.
    const lowered = toPayload(followPaymentAmount(sale, "checkout", 60)!);
    expect(server(sale, new Map(), "checkout", 60, lowered)).toBe("accepted");
    expect(allocationsExceedAmount(checkout as never, 60, lowered)).toBe(false);
    expect(firstOverbookedPlacement(sale, [{ id: "checkout", allocations: lowered }], new Map())).toBeNull();
  });
});
