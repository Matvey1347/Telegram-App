import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AdCampaign } from "@/lib/api";
import { renderWithProviders } from "@/test/render-with-providers";
import { PurchaseRows } from "./purchase-rows";
import { PurchasesHeader } from "./purchases-header";
import { HypothesesSection } from "../ads-workspace-hypotheses";
import { AdHypothesisAvatar } from "../ad-hypothesis-avatar";

vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => true }));

const run = Math.random().toString(36).slice(2, 8);
const title = `Campaign ${run}`;
const campaign = {
  id: run, title, telegramChannelId: "channel", currency: "USD", price: 50,
  joinedCount: 0, advertisingChannels: [], inviteLinks: [{ id: "link", name: "link", joinedCount: 20, requestedCount: 5 }],
  telegramChannel: { id: "channel", title: "My channel" },
} as unknown as AdCampaign;

describe("v2 purchases", () => {
  it("uses the displayed translated name for a fallback avatar", () => {
    renderWithProviders(<AdHypothesisAvatar hypothesis={{ name: "All channels" } as never} compactTable displayName="Все каналы" />);
    expect(screen.getByText("В")).toBeInTheDocument();
  });
  it("uses matching compact columns for hypotheses", () => {
    const hypothesis = { id: "h", name: "Test hypothesis", campaignsCount: 1,
      summary: { campaignsCount: 1, totalSpend: 50, totalJoinedSubscribers: 20, totalPendingSubscribers: 5, totalAttributedSubscribers: 25, avgCpa: 2, kpiStatus: "good" } };
    renderWithProviders(<HypothesesSection hypotheses={[hypothesis as never]} loading={false} error={null}
      moneySettings={{ primaryCurrency: "USD", currencyDisplayMode: "code" } as never}
      onEdit={vi.fn()} onDelete={vi.fn()} onOpenCampaigns={vi.fn()} onOpenHistory={vi.fn()} onToggleExclude={vi.fn()} />);
    const table = within(screen.getByRole("table"));
    for (const label of ["Spend", "Attributed", "Per request", "Per subscriber", "Unsubscribed"]) {
      expect(table.getByRole("columnheader", { name: label })).toBeVisible();
    }
  });

  it("labels unsubscribe percentage as an observed, incomplete cohort", () => {
    const hypothesis = { id: "h", name: "Observed", campaignsCount: 1,
      summary: { campaignsCount: 1, totalSpend: 50, totalJoinedSubscribers: 80, totalPendingSubscribers: 0,
        totalAttributedSubscribers: 80, observedMembershipJoined: 10, observedMembershipLeft: 2, membershipIncomplete: true, kpiStatus: "unknown" } };
    renderWithProviders(<HypothesesSection hypotheses={[hypothesis as never]} loading={false} error={null}
      moneySettings={{ primaryCurrency: "USD", currencyDisplayMode: "code" } as never}
      onEdit={vi.fn()} onDelete={vi.fn()} onOpenCampaigns={vi.fn()} onOpenHistory={vi.fn()} onToggleExclude={vi.fn()} />);
    expect(screen.getByText(/20%/)).toBeVisible();
    expect(screen.getByText(/incomplete/i)).toBeVisible();
    expect(screen.getByText(/2 of 10 recorded/i)).toBeVisible();
  });

  it("labels a drop from the subscriber peak as an estimate, not as recorded leaves", () => {
    const hypothesis = { id: "h", name: "Estimated", campaignsCount: 1,
      summary: { campaignsCount: 1, totalSpend: 50, totalJoinedSubscribers: 60, totalPendingSubscribers: 0,
        totalAttributedSubscribers: 60, observedMembershipJoined: 80, observedMembershipLeft: 20,
        membershipIncomplete: true, membershipEstimated: true, kpiStatus: "unknown" } };
    renderWithProviders(<HypothesesSection hypotheses={[hypothesis as never]} loading={false} error={null}
      moneySettings={{ primaryCurrency: "USD", currencyDisplayMode: "code" } as never}
      onEdit={vi.fn()} onDelete={vi.fn()} onOpenCampaigns={vi.fn()} onOpenHistory={vi.fn()} onToggleExclude={vi.fn()} />);
    expect(screen.getByText(/25%/)).toBeVisible();
    expect(screen.getByText("Estimate")).toBeVisible();
    expect(screen.getByText("20 of 80")).toBeVisible();
    expect(screen.queryByText(/recorded/i)).not.toBeInTheDocument();
  });

  it("leaves unsubscribe percentage unavailable when no cohort is recorded", () => {
    const hypothesis = { id: "h", name: "No observations", campaignsCount: 1,
      summary: { campaignsCount: 1, totalSpend: 50, totalJoinedSubscribers: 80, totalPendingSubscribers: 0,
        totalAttributedSubscribers: 80, observedMembershipJoined: null, observedMembershipLeft: null, membershipIncomplete: true, kpiStatus: "unknown" } };
    renderWithProviders(<HypothesesSection hypotheses={[hypothesis as never]} loading={false} error={null}
      moneySettings={{ primaryCurrency: "USD", currencyDisplayMode: "code" } as never}
      onEdit={vi.fn()} onDelete={vi.fn()} onOpenCampaigns={vi.fn()} onOpenHistory={vi.fn()} onToggleExclude={vi.fn()} />);
    const row = screen.getByRole("row", { name: /No observations/ });
    expect(within(row).getAllByRole("cell")[4]).toHaveTextContent("—");
    expect(within(row).queryByText(/incomplete/i)).not.toBeInTheDocument();
  });

  it("does not calculate hypothesis subscriber cost from incomplete counts", () => {
    const hypothesis = { id: "h", name: "Partial", campaignsCount: 1,
      summary: { campaignsCount: 1, totalSpend: 50, totalJoinedSubscribers: 10, totalPendingSubscribers: 0, totalAttributedSubscribers: 10, avgCpa: null, kpiStatus: "unknown" } };
    renderWithProviders(<HypothesesSection hypotheses={[hypothesis as never]} loading={false} error={null}
      moneySettings={{ primaryCurrency: "USD", currencyDisplayMode: "code" } as never}
      onEdit={vi.fn()} onDelete={vi.fn()} onOpenCampaigns={vi.fn()} onOpenHistory={vi.fn()} onToggleExclude={vi.fn()} />);
    expect(screen.queryByText("5 $")).not.toBeInTheDocument();
  });

  it("opens hypothesis history on the row but keeps the campaigns control separate", async () => {
    const hypothesis = { id: "h", name: "Hypothesis row", campaignsCount: 1,
      summary: { campaignsCount: 1, totalSpend: 50, totalJoinedSubscribers: 10, totalPendingSubscribers: 0, totalAttributedSubscribers: 10, avgCpa: 5, kpiStatus: "good" } };
    const onOpenHistory = vi.fn();
    const onOpenCampaigns = vi.fn();
    renderWithProviders(<HypothesesSection hypotheses={[hypothesis as never]} loading={false} error={null}
      moneySettings={{ primaryCurrency: "USD", currencyDisplayMode: "code" } as never}
      onEdit={vi.fn()} onDelete={vi.fn()} onOpenCampaigns={onOpenCampaigns} onOpenHistory={onOpenHistory} onToggleExclude={vi.fn()} />);
    await userEvent.click(screen.getByText("50 $"));
    expect(onOpenHistory).toHaveBeenCalledWith(hypothesis);
    onOpenHistory.mockClear();
    await userEvent.click(screen.getByRole("button", { name: /Campaigns: 1/ }));
    expect(onOpenCampaigns).toHaveBeenCalledWith(hypothesis);
    expect(onOpenHistory).not.toHaveBeenCalled();
  });
  it("opens analytics from a compact table row", async () => {
    renderWithProviders(<PurchaseRows campaigns={[campaign]} />);
    const table = screen.getByRole("table");
    await userEvent.click(within(table).getByRole("button", { name: title }));
    expect(await screen.findByRole("dialog", { name: title })).toBeVisible();
  });

  it("shows the target channel avatar in the campaign table", () => {
    const channel = { ...campaign.telegramChannel, photoUrl: "/channel-photo.jpg", presentationIconPresentation: { type: "unicode", value: "🚀" } };
    renderWithProviders(<PurchaseRows campaigns={[{ ...campaign, telegramChannel: channel } as AdCampaign]} />);
    expect(screen.getByRole("table").querySelector('img[src="/channel-photo.jpg"]')).toBeInTheDocument();
  });

  it("shows the price per subscriber and keeps editing and exclusion in the row menu", async () => {
    const actions = { onEdit: vi.fn(), onDelete: vi.fn(), onToggleExclude: vi.fn() };
    renderWithProviders(<PurchaseRows campaigns={[campaign]} rates={[]} {...actions} />);
    expect(screen.getByRole("button", { name: title })).toBeInTheDocument();
    // 50 $ over 20 joined + 5 pending
    expect(screen.getByText("2 $")).toBeInTheDocument();
    expect(screen.getByText("50 $")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: `Actions for ${title}` }));
    const items = within(screen.getByRole("menu")).getAllByRole("menuitem").map((item) => item.textContent);
    expect(items).toEqual(["Edit campaign", "Exclude from analytics", "Delete campaign"]);
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit campaign" }));
    expect(actions.onEdit).toHaveBeenCalledWith(campaign);
    await userEvent.click(screen.getByRole("button", { name: title }));
    expect(await screen.findByRole("dialog", { name: title })).toBeInTheDocument();
  });

  it("shows the full dated title, both prices and one unsubscribe percentage in the table", () => {
    const row = { ...campaign, placementDate: "2026-12-25T12:00:00Z", leftCount: 5 };
    renderWithProviders(<PurchaseRows campaigns={[row]} />);
    const table = within(screen.getByRole("table"));
    expect(table.getByText(`2026-12-25 | ${title}`)).toBeVisible();
    for (const value of ["50 $", "5", "20", "2 $", "2.50 $", "20%"]) {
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
    renderWithProviders(<PurchaseRows campaigns={[row]} />);
    expect(within(screen.getByRole("table")).getByText("50%")).toBeVisible();
  });

  it("does not report zero unsubscribes when the count and history are unknown", () => {
    const row = { ...campaign, leftCount: null } as unknown as AdCampaign;
    renderWithProviders(<PurchaseRows campaigns={[row]} />);
    const cells = within(screen.getByRole("row", { name: new RegExp(title) })).getAllByRole("cell");
    expect(cells[4]).toHaveTextContent("—");
  });

  it.each([["good", "text-emerald-600"], ["acceptable", "text-yellow-600"], ["bad", "text-red-600"]] as const)(
    "colors the server CPA for %s without a badge",
    (status, color) => {
      const kpi = { status, targetCpaFrom: null, targetCpa: 2, acceptableCpaFrom: null, acceptableCpa: 3, stopCpaFrom: 4 };
      const resultMoney = { currency: "USD", rateUnavailable: false, spend: 60, cpa: 2.4, peakCpa: null, kpi };
      renderWithProviders(<PurchaseRows campaigns={[{ ...campaign, resultMoney }]} />);
      expect(screen.getByText("2.40 $").closest("td")).toHaveClass(color);
      expect(screen.getByText("3 $")).toBeVisible();
      expect(screen.queryByText(/KPI/)).toBeNull();
    },
  );

  it("shows a dash, not a zero price, without a subscriber, and says when there is no exchange rate", () => {
    const empty = { ...campaign, resultMoney: { currency: "USD", rateUnavailable: true, spend: 50, cpa: null, peakCpa: null, kpi: null } };
    renderWithProviders(<PurchaseRows campaigns={[empty]} />);
    const cells = within(screen.getByRole("row", { name: new RegExp(title) })).getAllByRole("cell");
    expect(cells[2]).toHaveTextContent("—");
    expect(screen.queryByText("0 $")).not.toBeInTheDocument();
    expect(screen.getByText("Exchange rate unavailable")).toBeInTheDocument();
  });

  it("puts hypotheses and promo under ⋯ and keeps an active filter visible", async () => {
    const clear = vi.fn();
    const onCreate = vi.fn();
    renderWithProviders(<PurchasesHeader title="Ad campaigns" createLabel="Create campaign" onCreate={onCreate}
      activeFilter={{ label: "autumn", clear }} />);
    await userEvent.click(screen.getByRole("button", { name: "Create campaign" }));
    expect(onCreate).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "autumn" }));
    expect(clear).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("menuitem", { name: "Hypotheses" })).toHaveAttribute("href", "/ad-campaigns?section=hypotheses");
    expect(screen.getByRole("menuitem", { name: "Promo" })).toHaveAttribute("href", "/ad-campaigns?section=promo");
    expect(screen.queryByRole("menuitem", { name: /table view|row view/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Filters" })).toBeNull();
  });
});
