import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SharedExpenseBreakdownRows } from "./shared-expense-breakdown-rows";

const t = (_uk: string, en: string) => en;
const fmt = (value: number, currency: string) => `${value.toFixed(2)} ${currency}`;
const base = { total: 123.65, refunded: [] as never[], refundedTotal: 0, debts: [] as never[], debtsTotal: 0, own: 43.65 };

describe("SharedExpenseBreakdownRows", () => {
  it("shows total, refunded now with person and account, debts and the net share", () => {
    render(<div><SharedExpenseBreakdownRows t={t} fmt={fmt} currency="PLN" breakdown={{
      ...base, refundedTotal: 40, refunded: [{ id: "r", name: "Ana", accountName: "Bank", amount: 40, received: 40, currency: "PLN" }] as never,
      debtsTotal: 40, debts: [{ name: "Bohdan", amount: 40 }] as never,
    }} /></div>);
    expect(screen.getByText("Expense amount").nextSibling).toHaveTextContent("123.65 PLN");
    expect(screen.getByText("Received now").nextSibling).toHaveTextContent("40.00 PLN");
    expect(screen.getByText("Ana → Bank")).toBeInTheDocument();
    expect(screen.getByText("Recorded as debts").nextSibling).toHaveTextContent("40.00 PLN");
    expect(screen.getByText("Bohdan")).toBeInTheDocument();
    expect(screen.getByText("Your share").nextSibling).toHaveTextContent("43.65 PLN");
  });

  it("collapses many debts into a compact expandable list", () => {
    const debts = Array.from({ length: 30 }, (_, i) => ({ name: `Person ${i}`, amount: 1 }));
    const { container } = render(<div><SharedExpenseBreakdownRows t={t} fmt={fmt} currency="PLN" breakdown={{ ...base, debts: debts as never, debtsTotal: 30 }} /></div>);
    expect(screen.getByText("Show debts (30)")).toBeInTheDocument();
    expect(container.querySelector("details")?.hasAttribute("open")).toBe(false);
    expect(screen.queryByText("Refunded now")).not.toBeInTheDocument();
  });
});
