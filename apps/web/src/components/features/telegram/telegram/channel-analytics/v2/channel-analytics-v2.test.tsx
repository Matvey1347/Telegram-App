import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ChannelAnalyticsV2 } from "./channel-analytics-v2";

vi.mock("@/components/layout/page-tab-head", () => ({ PageTabHead: () => null }));
vi.mock("@/components/features/growth/ad-sales/telegram-channel-ad-sales-section", () => ({
  TelegramChannelAdSalesSection: () => <p>ad sales block</p>,
}));
vi.mock("../channel-analytics-blocks", () => ({
  ChannelAnalyticsPanels: () => <p>overview panels</p>,
  ChannelAnalyticsCharts: () => <p>charts block</p>,
  ChannelAnalyticsModals: () => null,
}));
vi.mock("../channel-analytics-hero", () => ({
  ChannelAnalyticsHeroSkeleton: () => null,
  ChannelMetricsDeck: () => <p>metrics deck</p>,
  RangePicker: () => <p>range picker</p>,
}));
vi.mock("../channel-analytics-lists", () => ({
  CampaignAttributionSection: () => <p>campaigns block</p>,
  ChannelPostMetricsSection: () => <p>posts block</p>,
  RawInviteLinksSection: () => <p>links block</p>,
}));

function setup() {
  const queries = {
    setOpenSections: vi.fn(),
    setSyncScopeOpen: vi.fn(),
    setSyncStatusOpen: vi.fn(),
    setChannelSettingsOpen: vi.fn(),
  };
  const report = {
    activeChannel: { title: "Demo", photoUrl: "https://example.test/p.jpg" },
    computed: { subscribers: 10 },
    latestSnapshot: null,
    isInitialPageLoading: false,
    statCards: [],
  };
  render(
    <ChannelAnalyticsV2
      id="c1"
      canEdit
      canEditPosts
      queries={queries as never}
      report={report as never}
      syncMutation={{ isPending: false } as never}
      manualMetricsMutation={{} as never}
    />,
  );
  return queries;
}

describe("ChannelAnalyticsV2", () => {
  it("reaches every classic block through its tabs and opens lazy sections", async () => {
    const queries = setup();
    expect(screen.getByText("metrics deck")).toBeInTheDocument();
    expect(screen.getByText("overview panels")).toBeInTheDocument();
    expect(screen.queryByText("posts block")).not.toBeInTheDocument();
    for (const [tab, blocks, opened] of [
      ["Sources and links", ["campaigns block", "links block"], { campaigns: true, inviteLinks: true }],
      ["Posts", ["posts block"], { posts: true }],
      ["Charts", ["charts block"], { charts: true }],
      ["Ad sales", ["ad sales block"], null],
    ] as const) {
      queries.setOpenSections.mockClear();
      await userEvent.click(screen.getByRole("button", { name: tab }));
      for (const block of blocks) expect(screen.getByText(block)).toBeInTheDocument();
      if (opened) {
        const update = queries.setOpenSections.mock.calls[0][0];
        expect(update({ other: false })).toEqual({ other: false, ...opened });
      } else {
        expect(queries.setOpenSections).not.toHaveBeenCalled();
      }
    }
  });

  it("keeps the header actions", async () => {
    const queries = setup();
    await userEvent.click(screen.getByRole("button", { name: /Sync/ }));
    expect(queries.setSyncScopeOpen).toHaveBeenCalledWith(true);
    await userEvent.click(screen.getByRole("button", { name: "Channel actions" }));
    await userEvent.click(screen.getByText("Settings"));
    expect(queries.setChannelSettingsOpen).toHaveBeenCalledWith(true);
    await userEvent.click(screen.getByRole("button", { name: "Channel actions" }));
    await userEvent.click(screen.getByText("Sync status"));
    expect(queries.setSyncStatusOpen).toHaveBeenCalledWith(true);
  });
});
