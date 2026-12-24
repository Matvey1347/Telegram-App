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

it("shows product shares, unpriced requests and spend that has no channel", () => {
  render(<AiSpendingBreakdown data={{
    from: "2026-12-01", to: "2026-12-22",
    byProduct: [
      { product: "CHANNELS", requests: 9, knownCost: "17.500000000000", unpricedRequests: 3 },
      { product: "FINANCE_BOT", requests: 1, knownCost: "2.5", unpricedRequests: 0 },
    ],
    byPostingChannel: [{
      requests: 3, knownCost: "2", unpricedRequests: 1, channelId: "channel", title: "Channel", mode: "TEST",
    }],
  } as AiUsageDashboard} />);
  expect(screen.getByText(/01\.12\.2026 – 22\.12\.2026/)).toBeVisible();
  const channel = screen.getByText("Channel").closest("details")!;
  expect(within(channel).getByText("Channel").closest("summary")).toHaveTextContent("1 unpriced$2");
  expect(within(channel).getByText("Autopilot").closest("div")).toHaveTextContent(/\$0$/);
  expect(screen.getByText("Without a channel").closest("div")).toHaveTextContent("· 6 requests2 unpriced$15.5");
  expect(screen.queryByText("All channels by mode")).toBeNull();
  const products = screen.getByRole("region", { name: "AI spend by product" });
  expect(within(products).getByText(/^87\.5%/)).toBeVisible();
  expect(within(products).getByText(/^12\.5%/)).toBeVisible();
});

it.each([
  ["8200.005000000000", "$8200.01", "$16400.01"],
  ["8200.004999999999", "$8200", "$16400.01"],
])("shows %s in the product chart exactly like in the channel list", (knownCost, shown, total) => {
  render(<AiSpendingBreakdown data={{
    byProduct: [
      { product: "CHANNELS", requests: 1, knownCost, unpricedRequests: 0 },
      { product: "OTHER", requests: 1, knownCost: "8200.005000000000", unpricedRequests: 0 },
    ],
    byPostingChannel: [{ requests: 1, knownCost, unpricedRequests: 0, channelId: "c", title: "Channel", mode: "TEST" }],
  } as AiUsageDashboard} />);
  const chart = within(screen.getByRole("region", { name: "AI spend by product" }));
  expect(chart.getByText("Channels").closest("div")).toHaveTextContent(`${shown}50%`);
  expect(chart.getByText(total)).toBeVisible();
  expect(screen.getByText("Channel").closest("summary")).toHaveTextContent(new RegExp(`\\${shown}$`));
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
