import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { DashboardComparison } from "@telegram-system/shared";
import { DashboardChannelRating } from "./dashboard-channel-rating";

const m = (o: object) => ({
  earned: null,
  unsubscribed: null,
  reach24: null,
  reach48: null,
  reach72: null,
  requestPrice: 1,
  breakEvenInvestment: null,
  ...o,
});
const period = (rows: Record<string, object>) => ({
  from: "",
  to: "",
  overall: m({}),
  sales: null,
  channels: Object.entries(rows).map(([id, o]) => ({
    id,
    title: id,
    photoUrl: null,
    metrics: m(o),
  })),
});
const data = (cur: Record<string, object>, prev: Record<string, object>) =>
  ({
    currency: "UAH",
    periods: [period(cur), period(prev)],
    postcardTheory: {
      selected: { from: "", to: "", channels: [] },
      months: [],
    },
  }) as unknown as DashboardComparison;

describe("DashboardChannelRating", () => {
  it("uses the same stale statistics state as the channel list", () => {
    const d = data({ a: {} }, { a: {} });
    Object.assign(d.periods[0].channels[0], {
      channelStatsHealth: {
        status: "error",
        lastSuccessAt: "2026-10-01T00:00:00Z",
        ageDays: 10,
        isStale: true,
        autoSyncEnabled: true,
        errorCode: "CHANNEL_STATS_FAILED",
      },
    });
    render(<DashboardChannelRating data={d} />);
    expect(screen.getByText(/channel data is stale/i)).toBeInTheDocument();
  });
  it("lists a channel without any measurement last with the reason", () => {
    const d = data({ a: {} }, { a: {} });
    d.periods[0].from = "2026-12-01";
    d.periods[0].to = "2026-12-10";
    render(<DashboardChannelRating data={d} />);
    expect(screen.getByText(/No daily subscriber departure data.*2026-12-01.*2026-12-10/)).toBeTruthy();
    expect(screen.queryByText(/enable channel statistics sync/i)).toBeNull();
  });

  it("explains when channel statistics synchronization is disabled", () => {
    const d = data({ a: {} }, { a: {} });
    Object.assign(d.periods[0].channels[0], { channelStatsSyncEnabled: false });
    render(<DashboardChannelRating data={d} />);
    expect(screen.getByText(/Channel statistics sync is disabled/)).toBeTruthy();
  });

  it("scores a sparse-history channel from the estimate and marks it", () => {
    const d = data({ a: {} }, { a: {} });
    d.periods[0].channels[0].estimate = {
      startSubscribers: 1000,
      left: 10,
      joined: 0,
      observedDays: 5,
      totalDays: 30,
      reach: 120,
    };
    d.periods[1].channels[0].estimate = {
      startSubscribers: 1000,
      left: null,
      joined: null,
      observedDays: 0,
      totalDays: 30,
      reach: 100,
    };
    render(<DashboardChannelRating data={d} />);
    expect(screen.getByText(/Estimated from incomplete history/)).toBeTruthy();
    expect(screen.queryByText(/No measurements/)).toBeNull();
  });

  it("shows the CPA target with all its decimals", () => {
    const d = data({ a: { reach72: 150 } }, { a: { reach72: 100 } });
    Object.assign(d.periods[0].channels[0], { ratingInputs: { cpm: 100, targetCpa: 0.125 } });
    const { container } = render(<DashboardChannelRating data={d} />);
    expect(container.textContent).toMatch(/0[.,]125грн/);
  });

  it("shows best, worst and the class of every channel", () => {
    render(
      <DashboardChannelRating
        data={data(
          {
            Top: { reach72: 150, earned: 300, breakEvenInvestment: 50, unsubscribed: 0 },
            Low: { reach72: 50, earned: 10, breakEvenInvestment: 400, unsubscribed: 0 },
          },
          { Top: { reach72: 100 }, Low: { reach72: 100 } },
        )}
      />,
    );
    expect(screen.getByText("Best")).toBeTruthy();
    expect(screen.getByText("Worst")).toBeTruthy();
    expect(screen.getByText("Main: keep sending traffic")).toBeTruthy();
    expect(screen.getByText("Top up with overflow only")).toBeTruthy();
  });
});
