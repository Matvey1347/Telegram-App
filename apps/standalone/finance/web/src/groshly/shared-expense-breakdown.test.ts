import { describe, expect, it } from "vitest";
import { sharedExpenseBreakdown } from "./shared-expense-breakdown";

describe("shared expense breakdown", () => {
  it("is absent for an ordinary expense", () => {
    expect(sharedExpenseBreakdown({ amount: "100" })).toBeNull();
  });

  it("separates the refunded part, the debts and the net share", () => {
    const result = sharedExpenseBreakdown({
      amount: "123.65", economicAmount: "43.65",
      sharedParticipants: [
        { name: "Ana", amount: "40", refund: { accountId: "bank", amount: "40" } },
        { name: "Bohdan", amount: "40" },
      ],
      refunds: [{ id: "r1", name: "Ana", accountName: "Bank", currency: "PLN", amount: "40", amountInExpenseCurrency: "40" }],
    } as never, [{ id: "d9", name: "Bohdan debt" }]);
    expect(result).toMatchObject({ total: 123.65, refundedTotal: 40, debtsTotal: 40, own: 43.65 });
    expect(result?.refunded).toEqual([expect.objectContaining({ name: "Ana", accountName: "Bank", amount: 40 })]);
    expect(result?.debts).toEqual([{ name: "Bohdan", amount: 40 }]);
  });

  it("writes only the unreturned remainder of a partly refunded share to debts", () => {
    const result = sharedExpenseBreakdown({
      amount: "100",
      sharedParticipants: [{ name: "Ana", amount: "30", debtId: "d1", refund: { accountId: "bank", amount: "10" } }],
      refunds: [{ id: "r1", name: "Ana", accountName: "Bank", currency: "PLN", amount: "10", amountInExpenseCurrency: "10" }],
    } as never, [{ id: "d1", name: "Ana debt" }]);
    expect(result?.debts).toEqual([{ name: "Ana debt", amount: 20 }]);
    expect(result?.own).toBe(70);
  });

  it("does not mix refunds of participants who share a name", () => {
    const result = sharedExpenseBreakdown({
      amount: "200",
      sharedParticipants: [
        { name: "Ana", amount: "50", refund: { accountId: "bank", amount: "10" } },
        { name: "Ana", amount: "80", refund: { accountId: "cash", amount: "60" } },
      ],
      refunds: [
        { id: "r1", name: "Ana", accountId: "bank", accountName: "Bank", currency: "PLN", amount: "10", amountInExpenseCurrency: "10" },
        { id: "r2", name: "Ana", accountId: "cash", accountName: "Cash", currency: "PLN", amount: "60", amountInExpenseCurrency: "60" },
      ],
    } as never);
    expect(result?.debts).toEqual([{ name: "Ana", amount: 40 }, { name: "Ana", amount: 20 }]);
    expect(result?.debtsTotal).toBe(60);
  });

  it("keeps long debt lists intact for the compact view", () => {
    const sharedParticipants = Array.from({ length: 12 }, (_, i) => ({ name: `P${i}`, amount: "5" }));
    expect(sharedExpenseBreakdown({ amount: "100", sharedParticipants } as never)?.debts).toHaveLength(12);
  });
});
