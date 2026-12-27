import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AdCampaign } from "@/lib/api";
import { renderWithProviders } from "@/test/render-with-providers";
import { PurchaseRows } from "./purchase-rows";
import { PurchasesHeader } from "./purchases-header";

const run = Math.random().toString(36).slice(2, 8);
const title = `Campaign ${run}`;
const campaign = {
  id: run, title, telegramChannelId: "channel", currency: "USD", price: 50,
  joinedCount: 0, advertisingChannels: [], inviteLinks: [{ id: "link", name: "link", joinedCount: 20, requestedCount: 5 }],
  telegramChannel: { id: "channel", title: "My channel" },
} as unknown as AdCampaign;

describe("v2 purchases", () => {
  it("shows the price per subscriber and keeps only the four requested actions in the row menu", async () => {
    const actions = { onEdit: vi.fn(), onDelete: vi.fn(), onToggleExclude: vi.fn(), onRefreshInviteLinks: vi.fn() };
    renderWithProviders(<PurchaseRows campaigns={[campaign]} rates={[]} {...actions} />);
    expect(screen.getByRole("link", { name: title })).toHaveAttribute("href", `/ad-campaigns/${run}`);
    // 50 USD over 20 joined + 5 pending
    expect(screen.getByText("2 USD")).toBeInTheDocument();
    expect(screen.getByText("50 USD")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: `Actions for ${title}` }));
    const items = within(screen.getByRole("menu")).getAllByRole("menuitem").map((item) => item.textContent);
    expect(items).toEqual(["Open trend", "Edit campaign", "Refresh invite-link data", "Delete campaign"]);
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit campaign" }));
    expect(actions.onEdit).toHaveBeenCalledWith(campaign);
  });

  it("shows the full dated title, both prices and one unsubscribe percentage in the table", () => {
    const row = { ...campaign, placementDate: "2026-12-25T12:00:00Z", leftCount: 5 };
    renderWithProviders(<PurchaseRows campaigns={[row]} table />);
    const table = within(screen.getByRole("table"));
    expect(table.getByText(`2026-12-25 | ${title}`)).toBeVisible();
    for (const value of ["50 USD", "5", "20", "2 USD", "2.50 USD", "20%"]) {
      expect(table.getByText(value)).toBeVisible();
    }
    expect(table.queryByText(/KPI|Creative/)).toBeNull();
  });

  it("uses the historical drawdown when the current unsubscribe count is unknown", () => {
    const row = { ...campaign, leftCount: null, inviteLinkHistorySummary: {
      currentJoinedCount: 20, currentRequestedCount: 5, currentTotalAttributed: 25,
      peakJoinedCount: 45, peakRequestedCount: 5, peakTotalAttributed: 50,
      drawdownFromPeak: 25, drawdownPercent: 50, hasHighDropoff: true, inviteLinksCount: 1,
    } } as unknown as AdCampaign;
    renderWithProviders(<PurchaseRows campaigns={[row]} table />);
    expect(within(screen.getByRole("table")).getByText("50%")).toBeVisible();
  });

  it("does not report zero unsubscribes when the count and history are unknown", () => {
    const row = { ...campaign, leftCount: null } as unknown as AdCampaign;
    renderWithProviders(<PurchaseRows campaigns={[row]} table />);
    const cells = within(screen.getByRole("row", { name: new RegExp(title) })).getAllByRole("cell");
    expect(cells[4]).toHaveTextContent("—");
  });

  it.each([["good", "text-emerald-600"], ["acceptable", "text-yellow-600"], ["bad", "text-red-600"]] as const)(
    "colors the server CPA for %s without a badge",
    (status, color) => {
      const kpi = { status, targetCpaFrom: null, targetCpa: 2, acceptableCpaFrom: null, acceptableCpa: 3, stopCpaFrom: 4 };
      const resultMoney = { currency: "USD", rateUnavailable: false, spend: 60, cpa: 2.4, peakCpa: null, kpi };
      renderWithProviders(<PurchaseRows campaigns={[{ ...campaign, resultMoney }]} table />);
      expect(screen.getByText("2.40 USD")).toHaveClass(color);
      expect(screen.getByText("3 USD")).toBeVisible();
      expect(screen.queryByText(/KPI/)).toBeNull();
    },
  );

  it("shows a dash, not a zero price, without a subscriber, and says when there is no exchange rate", () => {
    const empty = { ...campaign, resultMoney: { currency: "USD", rateUnavailable: true, spend: 50, cpa: null, peakCpa: null, kpi: null } };
    renderWithProviders(<PurchaseRows campaigns={[empty]} />);
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByText("0 USD")).not.toBeInTheDocument();
    expect(screen.getByText("Exchange rate unavailable")).toBeInTheDocument();
  });

  it("puts table, filters, hypotheses and promo under ⋯ and keeps an active filter visible", async () => {
    const onToggleView = vi.fn();
    const onFilters = vi.fn();
    const clear = vi.fn();
    const onCreate = vi.fn();
    renderWithProviders(<PurchasesHeader title="Ad campaigns" createLabel="Create campaign" onCreate={onCreate}
      view="rows" onToggleView={onToggleView} onFilters={onFilters} activeFilter={{ label: "autumn", clear }} />);
    await userEvent.click(screen.getByRole("button", { name: "Create campaign" }));
    expect(onCreate).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "autumn" }));
    expect(clear).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("menuitem", { name: "Hypotheses" })).toHaveAttribute("href", "/ad-campaigns?section=hypotheses");
    expect(screen.getByRole("menuitem", { name: "Promo" })).toHaveAttribute("href", "/ad-campaigns?section=promo");
    await userEvent.click(screen.getByRole("menuitem", { name: "Table view" }));
    expect(onToggleView).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Filters" }));
    expect(onFilters).toHaveBeenCalled();
  });
});
