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
  expect(within(details).getByText("Testing")).toBeVisible();
  expect(within(details).getByText("Autopilot")).toBeVisible();
  expect(within(details).getByText("Other / unclassified")).toBeVisible();
});
