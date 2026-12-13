import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import type { DashboardSummary } from "@/lib/api-types/operations/dashboard";
import { DashboardInsights } from "./dashboard-insights";

it("does not render a per-category expense chart, only the spending mix", () => {
  const data = {
    expensesBreakdownForPeriod: { channels: 60, other: 40 },
    spendingMix: { advertising: 30, channelPurchases: 20, otherChannelExpenses: 10 },
    categoryBreakdown: [
      { id: "c1", name: "Hosting", amount: 40, flow: "expense", bucket: "other" },
    ],
  } as unknown as DashboardSummary;
  render(<DashboardInsights data={data} money={(amount) => `${amount} UAH`} />);
  expect(screen.getByRole("region", { name: "All spending" })).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: /categories/i })).toBeNull();
  expect(screen.queryByText("Hosting")).toBeNull();
});
