import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { DashboardFinanceRings } from "./dashboard-insights";

it("keeps empty rings visible and marks amounts when the accounting currency is used", () => {
  const zero = { amount: "0", currency: "USD" };
  render(<DashboardFinanceRings mix={{
    investments: zero,
    reinvestments: zero,
    channelExpenses: { amount: "60", currency: "UAH", rateUnavailable: true },
    otherExpenses: zero,
  }} />);
  expect(screen.getByText("Exchange rate unavailable")).toBeVisible();
  const capital = screen.getByRole("region", { name: "Capital contributions" });
  expect(capital.querySelector('circle[stroke-width="26"]')).toBeInTheDocument();
  expect(capital.querySelector("[data-segment]")).toBeNull();
  expect(screen.getByRole("region", { name: "All spending" })).toHaveTextContent("60.00 ₴");
});
