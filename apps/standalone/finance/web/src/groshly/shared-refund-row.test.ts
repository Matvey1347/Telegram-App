import { describe, expect, it } from "vitest";
import {
  chooseDebtMode, chooseMethod, isRowValid, refundNeedsOwnAmount, rowDebtMode, rowMethod, withRefundAccount, withShareAmount,
} from "./shared-refund-row";

const base = { id: "r1", amount: "50", debtId: "new", person: "Ana" };
const ctx = { eligibleDebtIds: new Set(["d1"]), accountExists: true };

describe("shared expense refund row", () => {
  it("defaults to a debt method and switches to received-now with one amount", () => {
    expect(rowMethod(base)).toBe("debt");
    const refund = chooseMethod(base, "refund", "bank");
    expect(refund).toMatchObject({ debtId: "refund", refundAccountId: "bank", refundAmount: "50" });
    expect(rowMethod(refund)).toBe("refund");
  });

  it("keeps the received amount equal to the share while currencies match", () => {
    const refund = chooseMethod(base, "refund", "bank");
    expect(withShareAmount(refund, "30", true).refundAmount).toBe("30");
    expect(refundNeedsOwnAmount(refund, true)).toBe(false);
  });

  it("asks for a separate received amount only for another currency or a legacy partial refund", () => {
    const refund = chooseMethod(base, "refund", "eur");
    expect(refundNeedsOwnAmount(refund, false)).toBe(true);
    expect(withShareAmount({ ...refund, refundAmount: "7" }, "60", false).refundAmount).toBe("7");
    expect(refundNeedsOwnAmount({ ...refund, refundAmount: "20" }, true)).toBe(true);
    expect(withRefundAccount(refund, "eur", false).refundAmount).toBe("");
    expect(withRefundAccount(refund, "cash", true).refundAmount).toBe("50");
  });

  it("keeps a saved partial refund when the account changes within the same currency", () => {
    const partial = { ...chooseMethod(base, "refund", "bank"), amount: "100", refundAmount: "30" };
    expect(withRefundAccount(partial, "cash", true).refundAmount).toBe("30");
    expect(withRefundAccount(partial, "eur", false).refundAmount).toBe("");
    expect(withRefundAccount({ ...partial, refundAmount: "" }, "cash", true, false).refundAmount).toBe("100");
  });

  it("separates new and existing debts and never mixes them with the refund fields", () => {
    const refund = chooseMethod(base, "refund", "bank");
    const debt = chooseMethod(refund, "debt", "bank");
    expect(debt).toMatchObject({ debtId: "new", refundAccountId: undefined, refundAmount: undefined });
    expect(rowDebtMode(debt)).toBe("new");
    const existing = chooseDebtMode(debt, "existing");
    expect(rowDebtMode(existing)).toBe("existing");
    expect(existing.person).toBe("");
    expect(rowDebtMode({ ...existing, debtId: "d1" })).toBe("existing");
  });

  it("validates each method on its own", () => {
    expect(isRowValid(base, ctx)).toBe(true);
    expect(isRowValid({ ...base, person: " " }, ctx)).toBe(false);
    expect(isRowValid(chooseDebtMode(base, "existing"), ctx)).toBe(false);
    expect(isRowValid({ ...chooseDebtMode(base, "existing"), debtId: "d1" }, ctx)).toBe(true);
    expect(isRowValid({ ...base, debtId: "gone" }, ctx)).toBe(false);
    const refund = chooseMethod(base, "refund", "bank");
    expect(isRowValid(refund, ctx)).toBe(true);
    expect(isRowValid(refund, { ...ctx, accountExists: false })).toBe(false);
    expect(isRowValid({ ...refund, person: "" }, ctx)).toBe(false);
  });
});
