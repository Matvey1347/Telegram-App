import { describe, expect, it } from "vitest";
import { dealFigures, outstandingAmount, receivedMoney } from "./deal-figures";

type Input = Parameters<typeof dealFigures>[0];
const figures = (prices: string[], paid: string[], extra: object = {}, sale: object = {}) => dealFigures({
  sale: { status: "CONFIRMED", totalAgreedAmount: "100", placements: [{ agreedPrice: "60" }, { agreedPrice: "40" }], ...sale },
  drafts: prices.map((agreedPrice) => ({ agreedPrice })), payments: paid.map((amount) => ({ amount })),
  freeDeal: false, leadFields: null, pricingTotal: null, ...extra } as unknown as Input);

describe("the money of a deal", () => {
  it("is closed by one payment, whatever its sum, unless it is paid per lead", () => {
    expect(outstandingAmount({ leads: false, total: 100, received: 0 })).toBe(100);
    expect(outstandingAmount({ leads: false, total: 100, received: 40 })).toBe(0);
    expect(outstandingAmount({ leads: true, total: 100, received: 40 })).toBe(60);
    expect(outstandingAmount({ leads: true, total: 0.3, received: 0.1 })).toBe(0.2);
    expect(outstandingAmount({ leads: true, total: 100, received: 140 })).toBe(0);
    expect(outstandingAmount({ leads: true, total: 100, received: 40, foreign: ["EUR"] })).toBeNull();
  });

  it("follows typed prices and payments; a cleared price counts as zero, as it is saved", () => {
    expect(figures(["60", "40"], [])).toMatchObject({ total: 100, repriced: false, owed: true });
    expect(figures(["110", "40"], ["50"])).toMatchObject({ total: 150, received: 50, repriced: true, owed: false });
    expect(figures(["", "40"], [])).toMatchObject({ total: 40, outstanding: 40 });
    expect(figures(["60", "40"], ["40"], { freeDeal: true })).toMatchObject({ total: 0, received: 0, free: true, owed: false });
  });

  it("keeps a sum that was not made of the placements' prices", () => {
    expect(figures(["0", "0"], [], {}, { placements: [{ agreedPrice: "0" }, { agreedPrice: "0" }] })).toMatchObject({ total: 100, repriced: false });
  });

  it("never adds an old payment in euros to a deal in dollars", () => {
    const euro = { amount: "50", currency: "EUR" }, dollars = { amount: "40", currency: "USD" };
    const mixed = (payments: object[], extra: object = {}) => figures(["60", "40"], [], { payments, ...extra }, { settlementCurrency: "USD" });
    expect(receivedMoney([euro, dollars, { ...euro, amount: "5" }], "USD")).toEqual({ received: 40, foreign: [{ amount: 55, currency: "EUR" }] });
    expect(mixed([dollars, euro], { leadFields: "fields" })).toMatchObject({ received: 40, foreign: [{ amount: 50, currency: "EUR" }], outstanding: null, owed: false });
    expect(mixed([euro], { leadFields: "fields" })).toMatchObject({ received: 0, outstanding: null, owed: false });
    // Any payment closes a regular deal, whatever its currency.
    expect(mixed([euro])).toMatchObject({ received: 0, foreign: [{ amount: 50, currency: "EUR" }], outstanding: 0, owed: false });
    expect(mixed([dollars, euro], { freeDeal: true })).toMatchObject({ received: 0, foreign: [], free: true });
  });

  it("does not call a new leads deal free: its money is still to come", () => {
    const fresh = { financeSkipped: true, totalAgreedAmount: "0", placements: [] };
    expect(figures([], [], { leadFields: "fields" }, fresh)).toMatchObject({ free: false, owed: true });
    expect(figures([], [], {}, fresh)).toMatchObject({ free: true, owed: false });
    expect(figures([], ["20"], { leadFields: "fields", pricingTotal: "50" }, fresh)).toMatchObject({ total: 50, outstanding: 30, owed: true });
  });
});
