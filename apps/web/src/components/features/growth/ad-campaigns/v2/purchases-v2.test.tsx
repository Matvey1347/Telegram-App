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
  it("shows the price per subscriber and keeps editing and exclusion in the row menu", async () => {
    const actions = { onEdit: vi.fn(), onDelete: vi.fn(), onToggleExclude: vi.fn() };
    renderWithProviders(<PurchaseRows campaigns={[campaign]} rates={[]} {...actions} />);
    expect(screen.getByRole("button", { name: title })).toBeInTheDocument();
    // 50 USD over 20 joined + 5 pending
    expect(screen.getByText("2 USD")).toBeInTheDocument();
    expect(screen.getByText("50 USD")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: `Actions for ${title}` }));
    const items = within(screen.getByRole("menu")).getAllByRole("menuitem").map((item) => item.textContent);
    expect(items).toEqual(["Edit campaign", "Exclude from analytics", "Delete campaign"]);
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit campaign" }));
    expect(actions.onEdit).toHaveBeenCalledWith(campaign);
    await userEvent.click(screen.getByRole("button", { name: title }));
    expect(await screen.findByRole("dialog", { name: title })).toBeInTheDocument();
  });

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
