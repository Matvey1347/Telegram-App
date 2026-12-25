import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AdCampaignsTable } from "@/components/features/growth/ad-campaigns/campaigns-table";
import type { AdCampaign } from "@/lib/api";
import { renderWithProviders } from "@/test/render-with-providers";

function campaign(overrides: Partial<AdCampaign> = {}): AdCampaign {
  return {
    id: "campaign-1",
    title: "Campaign",
    telegramChannelId: "channel-1",
    advertisingChannels: [],
    price: 100,
    priceInPrimaryCurrency: 100,
    exchangeRateToPrimary: 1,
    currency: "USD",
    joinedCount: 0,
    inviteLinks: [],
    admissionViewAnalytics: null,
    ...overrides,
  };
}

function renderTable(campaigns: AdCampaign[], showActions = false) {
  return renderWithProviders(
    <AdCampaignsTable
      campaigns={campaigns}
      moneySettings={{ currencyDisplayMode: "code" }}
      rates={[]}
      showActions={showActions}
      showHypotheses={false}
    />,
  );
}

describe("AdCampaignsTable admission view analytics", () => {
  it("shows server-valued spend, CPA and peak in UAH, with a marked native fallback", () => {
    const valuedCampaign = (currency: string, rateUnavailable = false) => ({
      ...campaign({ price: 18, joinedCount: 90 }),
      resultMoney: {
        currency, rateUnavailable, spend: currency === "UAH" ? 738 : 18,
        cpa: currency === "UAH" ? 8.2 : 0.2,
        peakCpa: currency === "UAH" ? 4.1 : 0.1,
        kpi: null,
      },
    });
    const { unmount } = renderTable([valuedCampaign("UAH")]);
    expect(screen.getByText("738.00 UAH")).toBeInTheDocument();
    expect(screen.getByText("8.20 UAH")).toBeInTheDocument();
    expect(screen.getByText("Peak 4.10 UAH")).toBeInTheDocument();
    expect(screen.queryByText("18.00 USD")).not.toBeInTheDocument();
    unmount();
    renderTable([valuedCampaign("USD", true)]);
    expect(screen.getByText("18.00 USD")).toBeInTheDocument();
    expect(screen.getByText("Exchange rate unavailable")).toBeInTheDocument();
  });

  it("keeps the performance card sized to its metrics instead of filling the table cell", () => {
    renderTable([campaign()]);

    expect(screen.getByTestId("campaign-performance-card")).toHaveClass(
      "w-fit",
      "max-w-full",
    );
  });

  it("keeps the standard results card with whichever Telegram counter is confirmed", () => {
    renderTable([campaign({
      periodCountsUnavailable: true,
      analytics: {
        joinedCount: null, requestedCount: 104, attributedCount: null,
        leftCount: 0, netGrowth: 0,
        costPerJoinedSubscriber: null, costPerNetSubscriber: null,
      },
    })]);
    const card = within(screen.getByTestId("campaign-performance-card"));
    expect(card.getByText("Spend")).toBeInTheDocument();
    expect(card.getByText("Joined —")).toBeInTheDocument();
    expect(card.getByText("Pending 104")).toBeInTheDocument();
    expect(card.getByText("CPA")).toBeInTheDocument();
  });

  it("says so when a start date keeps part of the links' people out of the numbers", () => {
    const link = { id: "link-1", name: "L", url: "https://t.me/+x", joinedCount: 565, requestedCount: 179 };
    const narrowed = (attributedCount: number, inviteLinkWindows: AdCampaign["inviteLinkWindows"]) => campaign({
      inviteLinks: [link] as AdCampaign["inviteLinks"],
      inviteLinkWindows,
      analytics: {
        joinedCount: 0, requestedCount: attributedCount, attributedCount,
        leftCount: 0, netGrowth: 0, costPerJoinedSubscriber: null, costPerNetSubscriber: null,
      },
    });
    const window = { inviteLinkId: "link-1", fromDate: "2026-11-12", currentRequests: true } as never;
    const { unmount } = renderTable([narrowed(179, [window])]);
    expect(screen.getByText("Counted since 12.11.2026, total on links 744")).toBeInTheDocument();
    unmount();
    renderTable([narrowed(744, [])]);
    expect(screen.queryByText(/total on links/)).not.toBeInTheDocument();
  });

  it("shows the latest streamed invite-link refresh progress beside the campaign action", () => {
    renderWithProviders(
      <AdCampaignsTable
        campaigns={[campaign()]}
        moneySettings={{ currencyDisplayMode: "code" }}
        rates={[]}
        showHypotheses={false}
        refreshingInviteLinkCampaignId="campaign-1"
        inviteLinkRefreshProgress={{
          campaignId: "campaign-1",
          current: 2,
          total: 3,
          item: {
            telegramChannelId: "channel-1",
            url: "https://t.me/+one",
            status: "refreshed",
            message: "Invite link refreshed",
          },
        }}
      />,
    );

    expect(screen.getByText("2/3: updated")).toBeInTheDocument();
  });


  it("compares CPA with KPI in the channel currency and renders only that currency", () => {
    renderTable([
      campaign({
        price: 11_400,
        priceInPrimaryCurrency: 255.29,
        currency: "UAH",
        telegramChannel: {
          id: "channel-1",
          title: "Channel",
          kpiCurrency: "UAH",
          targetCpa: 9,
          stopCpaFrom: 12,
        } as AdCampaign["telegramChannel"],
        inviteLinks: [
          {
            id: "link-1",
            joinedCount: 0,
            requestedCount: 281,
          } as NonNullable<AdCampaign["inviteLinks"]>[number],
        ],
      }),
    ]);

    expect(screen.getByText("KPI missed")).toBeInTheDocument();
    expect(screen.getByText(/11,400\.00 UAH/)).toBeInTheDocument();
    expect(screen.getByText(/40\.57 UAH/)).toBeInTheDocument();
    expect(screen.queryByText(/255\.29 USD/)).not.toBeInTheDocument();
  });

  it("renders the aggregate absolute and percentage drop from peak", () => {
    renderTable([
      campaign({
        inviteLinks: [
          {
            id: "link-1",
            joinedCount: 80,
            requestedCount: 10,
          } as NonNullable<AdCampaign["inviteLinks"]>[number],
        ],
        inviteLinkHistorySummary: {
          currentJoinedCount: 80,
          currentRequestedCount: 10,
          currentTotalAttributed: 90,
          peakJoinedCount: 100,
          peakRequestedCount: 10,
          peakTotalAttributed: 110,
          drawdownFromPeak: 20,
          drawdownPercent: 18.1818,
          hasHighDropoff: true,
          inviteLinksCount: 1,
        },
      }),
    ]);

    expect(screen.getByText(/Drop from peak 20 · 18\.2%/)).toBeInTheDocument();
    expect(screen.queryByText("Pending 0")).not.toBeInTheDocument();
  });

  it("opens trend from a metric chip and from the row actions menu", async () => {
    const user = userEvent.setup();
    const row = campaign({
      inviteLinks: [
        {
          id: "link-1",
          joinedCount: 80,
          requestedCount: 0,
        } as NonNullable<AdCampaign["inviteLinks"]>[number],
      ],
      inviteLinkHistory: {
        campaign: { id: "campaign-1", title: "Campaign" },
        inviteLinks: [],
        points: [],
        summary: {
          currentJoinedCount: 80,
          currentRequestedCount: 0,
          currentTotalAttributed: 80,
          peakJoinedCount: 100,
          peakRequestedCount: 0,
          peakTotalAttributed: 100,
          drawdownFromPeak: 20,
          drawdownPercent: 20,
          hasHighDropoff: true,
          inviteLinksCount: 1,
        },
      },
      inviteLinkHistorySummary: {
        currentJoinedCount: 80,
        currentRequestedCount: 0,
        currentTotalAttributed: 80,
        peakJoinedCount: 100,
        peakRequestedCount: 0,
        peakTotalAttributed: 100,
        drawdownFromPeak: 20,
        drawdownPercent: 20,
        hasHighDropoff: true,
        inviteLinksCount: 1,
      },
    });
    const firstRender = renderTable([row], true);

    await user.click(screen.getByRole("button", { name: "Peak 100" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    firstRender.unmount();

    renderTable([row], true);
    await user.click(
      screen.getByRole("button", { name: "Actions for Campaign" }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Open trend" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("renders exact batch uplift, estimated active and activation", async () => {
    const { container } = renderTable([
      campaign({
        admissionViewAnalytics: {
          batchesCount: 1,
          latestBatch: {
            id: "batch-1",
            status: "ACTIVE",
            detectionMode: "EXACT_DELTA",
            dataQuality: "GOOD",
            dataQualityReason: null,
            analysisStartedAt: "2026-01-01T00:00:00.000Z",
            firstObservedAt: "2026-01-01T00:00:00.000Z",
            endedAt: null,
            releasedSubscribersCount: 500,
            baselineMethod: "PRE_ADMISSION",
            baselineAvgViews: 200,
            currentAvgViews: 385,
            cumulativeAvgViewsUplift: 185,
            incrementalAvgViewsUplift: 35,
            estimatedActiveSubscribers: 185,
            activationRate: 37,
            trackedPostsCount: 5,
            originalTrackedPostsCount: 5,
            lastCollectedAt: "2026-01-02T00:00:00.000Z",
          },
          points: [
            {
              collectedAt: "2026-01-01T00:00:00.000Z",
              avgViews: 300,
              cumulativeAvgViewsUplift: 100,
              incrementalAvgViewsUplift: 100,
              estimatedActiveSubscribers: 100,
              activationRate: 20,
            },
            {
              collectedAt: "2026-01-02T00:00:00.000Z",
              avgViews: 385,
              cumulativeAvgViewsUplift: 185,
              incrementalAvgViewsUplift: 35,
              estimatedActiveSubscribers: 185,
              activationRate: 37,
            },
          ],
        },
      }),
    ]);

    // Контейнер скролла для узких экранов (~390px) сохраняется.
    const table = container.querySelector("table") as HTMLElement;
    expect(table.parentElement?.className).toContain("table-scroll");
    expect(table.className).toContain("min-w-[1120px]");
    expect(screen.getAllByText("View uplift").length).toBeGreaterThan(0);
    expect(screen.getByText("Exact")).toBeInTheDocument();
    expect(screen.getByText(/\+500/)).toBeInTheDocument();
    expect(screen.getByText(/\+185/)).toBeInTheDocument();
    expect(screen.getByText(/185 \/ 500/)).toBeInTheDocument();
    expect(screen.getByText(/Activation 37.0%/)).toBeInTheDocument();
    // С ≥2 точками лениво загруженный спарклайн реально рендерит график.
    await waitFor(() =>
      expect(
        container.querySelector(".h-14.w-24 .recharts-responsive-container"),
      ).not.toBeNull(),
    );
  });

  it("renders bootstrap batch as reconstructed observed growth", () => {
    const { container } = renderTable([
      campaign({
        admissionViewAnalytics: {
          batchesCount: 1,
          latestBatch: {
            id: "batch-1",
            status: "ACTIVE",
            detectionMode: "BOOTSTRAPPED_CUMULATIVE",
            dataQuality: "PARTIAL",
            dataQualityReason: "using_earliest_observed_metrics",
            analysisStartedAt: "2026-01-01T00:00:00.000Z",
            firstObservedAt: "2026-01-02T00:00:00.000Z",
            endedAt: null,
            releasedSubscribersCount: 500,
            baselineMethod: "EARLIEST_OBSERVED",
            baselineAvgViews: 240,
            currentAvgViews: 385,
            cumulativeAvgViewsUplift: 145,
            incrementalAvgViewsUplift: 50,
            estimatedActiveSubscribers: 145,
            activationRate: 29,
            trackedPostsCount: 5,
            originalTrackedPostsCount: 5,
            lastCollectedAt: "2026-01-03T00:00:00.000Z",
          },
          points: [],
        },
      }),
    ]);

    expect(screen.getByText("Reconstructed")).toBeInTheDocument();
    // Без точек графика нет.
    expect(container.querySelector(".h-14.w-24")).toBeNull();
    expect(
      screen.getByText(/Joined before first tracked sync/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Observed view growth/)).toBeInTheDocument();
    expect(screen.getByText(/Activation estimate 29.0%/)).toBeInTheDocument();
  });

  it("shows released group and warning when baseline is insufficient", () => {
    renderTable([
      campaign({
        admissionViewAnalytics: {
          batchesCount: 1,
          latestBatch: {
            id: "batch-1",
            status: "ACTIVE",
            detectionMode: "EXACT_DELTA",
            dataQuality: "INSUFFICIENT",
            dataQualityReason: "missing_pre_admission_post_metrics",
            analysisStartedAt: "2026-01-01T00:00:00.000Z",
            firstObservedAt: "2026-01-02T00:00:00.000Z",
            endedAt: null,
            releasedSubscribersCount: 500,
            baselineMethod: "UNAVAILABLE",
            baselineAvgViews: null,
            currentAvgViews: null,
            cumulativeAvgViewsUplift: null,
            incrementalAvgViewsUplift: null,
            estimatedActiveSubscribers: null,
            activationRate: null,
            trackedPostsCount: 0,
            originalTrackedPostsCount: 0,
            lastCollectedAt: null,
          },
          points: [],
        },
      }),
    ]);

    expect(screen.getByText(/\+500/)).toBeInTheDocument();
    expect(
      screen.getByText(/View growth: not enough historical post data/),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Not enough historical post measurements."),
    ).toBeInTheDocument();
  });

  it("does not render the block when no batch exists", () => {
    renderTable([campaign()]);

    expect(screen.queryByText("View uplift")).not.toBeInTheDocument();
  });
});

describe("AdCampaignsTable row editing", () => {
  it("opens the campaign editor when the campaign row is clicked", async () => {
    const onEdit = vi.fn();
    const target = campaign({ id: "campaign-edit", title: "Spring launch" });
    renderWithProviders(
      <AdCampaignsTable
        campaigns={[target]}
        moneySettings={{ currencyDisplayMode: "code" }}
        rates={[]}
        showActions
        showHypotheses={false}
        onEdit={onEdit}
      />,
    );

    await userEvent.click(screen.getByText(/Spring launch/));

    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: "campaign-edit" }));
  });
});

describe("AdCampaignsTable keyboard access", () => {
  it("opens the editor from a focusable campaign title", async () => {
    const onEdit = vi.fn();
    renderWithProviders(
      <AdCampaignsTable
        campaigns={[campaign({ title: "Spring push" })]}
        moneySettings={{ currencyDisplayMode: "code" }}
        rates={[]}
        showActions
        showHypotheses={false}
        onEdit={onEdit}
      />,
    );

    screen.getByRole("button", { name: /^Spring push/ }).focus();
    await userEvent.keyboard("{Enter}");

    expect(onEdit).toHaveBeenCalledTimes(1);
  });
});
