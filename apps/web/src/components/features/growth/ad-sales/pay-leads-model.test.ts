import { describe, expect, it } from "vitest";
import { buildPayLeadsPayload, isUnpaidLeadsDeal, payLeadsSummary } from "./pay-leads-model";

describe("pay leads model", () => {
  it("totals by cents without float drift", () => {
    expect(payLeadsSummary("0.10", { a: "3", b: "4" }).totalCents).toBe(70);
    expect(payLeadsSummary("1.15", { a: "3" }).total).toBe("3.45");
  });

  it("ignores empty and invalid counts and reports readiness", () => {
    const s = payLeadsSummary("5", { a: "2", b: "", c: "0", d: "1.5" });
    expect(s.rows).toEqual([{ saleId: "a", count: 2 }]);
    expect(s.invalid).toBe(true);
    expect(payLeadsSummary("5", { a: "2" }).invalid).toBe(false);
    expect(payLeadsSummary("0", { a: "2" }).invalid).toBe(true);
    expect(payLeadsSummary("5", {}).invalid).toBe(true);
  });

  it("builds the API payload from the account currency", () => {
    expect(
      buildPayLeadsPayload({
        accountId: "acc",
        currency: "EUR",
        paidAt: "2026-12-20T10:00:00.000Z",
        unitPrice: "2.5",
        counts: { s1: "3", s2: "1" },
      }),
    ).toEqual({
      accountId: "acc",
      currency: "EUR",
      paidAt: "2026-12-20T10:00:00.000Z",
      unitPrice: 2.5,
      sales: [
        { saleId: "s1", count: 3 },
        { saleId: "s2", count: 1 },
      ],
    });
  });
});

describe("isUnpaidLeadsDeal", () => {
  it("flags only live leads deals without received money", () => {
    expect(isUnpaidLeadsDeal({ dealKind: "LEADS", status: "CONFIRMED", totalPaidAmount: "0" })).toBe(true);
    expect(isUnpaidLeadsDeal({ dealKind: "LEADS", status: "CONFIRMED" })).toBe(true);
    expect(isUnpaidLeadsDeal({ dealKind: "LEADS", status: "CONFIRMED", totalPaidAmount: "10" })).toBe(false);
    expect(isUnpaidLeadsDeal({ dealKind: "LEADS", status: "CANCELLED", totalPaidAmount: "0" })).toBe(false);
    expect(isUnpaidLeadsDeal({ dealKind: "PLACEMENT", status: "CONFIRMED", totalPaidAmount: "0" })).toBe(false);
  });
});
