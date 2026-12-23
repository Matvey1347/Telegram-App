import { fireEvent, render, screen, within } from "@testing-library/react";
import type { AiUsageDashboard } from "@telegram-system/shared";
import { expect, it } from "vitest";
import { AiSpendingBreakdown } from "./ai-spending-breakdown";

it("shows one expandable channel, with its icon, exact total and existing categories", () => {
  const channel = { channelId: "channel", title: "Channel", requests: 1, unpricedRequests: 0,
    iconPresentation: { type: "unicode", value: "📣" } } as const;
  render(<AiSpendingBreakdown data={{
    byPostingChannel: [
      { ...channel, mode: "TEST", knownCost: "0.100000000000" },
      { ...channel, mode: "AUTOMATIC", knownCost: "0.200000000000" },
      { ...channel, mode: "OTHER", knownCost: "0.010000000000" },
    ],
  } as AiUsageDashboard} />);
  const summary = screen.getByText("Channel").closest("summary")!;
  const details = summary.closest("details")!;
  expect(within(summary).getByText("$0.31")).toBeInTheDocument();
  expect(summary).toHaveTextContent("📣");
  expect(details).not.toHaveAttribute("open");
  fireEvent.click(summary);
  expect(details).toHaveAttribute("open");
  expect(within(details).getByText("Settings checks")).toBeVisible();
  expect(within(details).getByText("Autopilot")).toBeVisible();
  expect(within(details).getByText("Other / unclassified")).toBeVisible();
});

it("shows workspace mode totals and product shares before opening a channel", () => {
  const test = { requests: 3, knownCost: "12.5", unpricedRequests: 1 };
  const automatic = { requests: 6, knownCost: "5", unpricedRequests: 0 };
  render(<AiSpendingBreakdown data={{
    byProduct: [
      { product: "CHANNELS", requests: 9, knownCost: "17.5", unpricedRequests: 1 },
      { product: "FINANCE_BOT", requests: 1, knownCost: "2.5", unpricedRequests: 0 },
    ],
    byPostingMode: [{ ...test, mode: "TEST" }, { ...automatic, mode: "AUTOMATIC" }],
    byPostingChannel: [{
      ...test, knownCost: "2", channelId: "channel", title: "Channel", mode: "TEST",
    }],
  } as AiUsageDashboard} />);
  const totals = screen.getByRole("region", { name: "All channels by mode" });
  expect(within(totals).getByText("$12.5")).toBeVisible();
  expect(within(totals).getByText("$5.00")).toBeVisible();
  expect(within(totals).getByText("1 unpriced")).toBeVisible();
  const channel = screen.getByText("Channel").closest("details")!;
  expect(channel).not.toHaveAttribute("open");
  fireEvent.click(within(channel).getByText("Channel"));
  expect(within(channel).getByText("Autopilot").closest("div")).toHaveTextContent("$0.00");
  const products = screen.getByRole("region", { name: "AI spend by product" });
  expect(within(products).getByText(/^87\.5%/)).toBeVisible();
  expect(within(products).getByText(/^12\.5%/)).toBeVisible();
});

it("splits money on the API key from work covered by the subscription", () => {
  const { rerender } = render(<AiSpendingBreakdown data={{
    byProvider: [
      { provider: "openai", requests: 2, knownCost: "1.5", unpricedRequests: 1 },
      { provider: "chatgpt", requests: 7, knownCost: "2.000000000000", unpricedRequests: 1 },
    ],
  } as AiUsageDashboard} />);
  const paid = screen.getByRole("region", { name: "Paid by" });
  expect(within(paid).getByText(/^API key/).closest("div")).toHaveTextContent("$1.51 unpriced");
  expect(within(paid).getByText(/^ChatGPT subscription/).closest("div")).toHaveTextContent(/\$2$/);
  rerender(<AiSpendingBreakdown data={{ byProvider: [{ provider: "openai", requests: 2, knownCost: "1.5", unpricedRequests: 0 }] } as AiUsageDashboard} />);
  expect(screen.queryByRole("region", { name: "Paid by" })).toBeNull();
});
