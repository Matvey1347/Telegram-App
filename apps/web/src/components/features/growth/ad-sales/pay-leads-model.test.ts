import { describe, expect, it } from "vitest";
import { buildPayLeadsPayload, isUnpaidLeadsDeal, payLeadsFingerprint, payLeadsSummary, remainingLeads, resolvePaidAt } from "./pay-leads-model";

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

  it("asks for the rest of a partly paid deal, not for the whole of it again", () => {
    const deal = { leadCount: 40, leadUnitPrice: "2.00", totalPaidAmount: "0", outstandingAmount: "80" };
    expect(remainingLeads(deal)).toBe(40);
    expect(remainingLeads({ ...deal, totalPaidAmount: "30", outstandingAmount: "50" })).toBe(25);
    expect(remainingLeads({ ...deal, totalPaidAmount: "79.5", outstandingAmount: "0.5" })).toBe(1);
    expect(remainingLeads({ ...deal, totalPaidAmount: "80", outstandingAmount: "0" })).toBe(0);
    expect(remainingLeads({ ...deal, leadUnitPrice: null, totalPaidAmount: "30", outstandingAmount: "50" })).toBe(0);
    expect(remainingLeads({})).toBe(0);
  });

  it("recognizes the same payment however it was typed, and a different one", () => {
    const same = payLeadsFingerprint("acc", "EUR", "2.5", { a: "3", b: "1" });
    expect(payLeadsFingerprint("acc", "EUR", "2,50", { b: "1", c: "", a: "3" })).toBe(same);
    expect(payLeadsFingerprint("acc", "EUR", "2.5", { a: "4", b: "1" })).not.toBe(same);
    expect(payLeadsFingerprint("other", "EUR", "2.5", { a: "3", b: "1" })).not.toBe(same);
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

  describe("resolvePaidAt", () => {
    const now = new Date(2026, 11, 21, 10, 30, 15);
    it("uses now when the date is empty", () => {
      expect(resolvePaidAt("", "", now)).toBe(now.toISOString());
      expect(resolvePaidAt("  ", "07:00", now)).toBe(now.toISOString());
    });
    it("keeps the typed local date and time", () => {
      expect(resolvePaidAt("2026-12-20", "08:15", now)).toBe(new Date(2026, 11, 20, 8, 15).toISOString());
    });
    it("takes the current time of day when only the date is set", () => {
      expect(resolvePaidAt("2026-12-20", "", now)).toBe(new Date(2026, 11, 20, 10, 30).toISOString());
    });
    it("rejects an unparsable time", () => {
      expect(resolvePaidAt("2026-12-20", "99:99", now)).toBeNull();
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
