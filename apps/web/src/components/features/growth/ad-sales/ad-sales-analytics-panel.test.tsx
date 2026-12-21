// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { telegramAdSalesApi } from "@/lib/api";
import { AdSalesAnalyticsPanel } from "./ad-sales-analytics-panel";

vi.mock("recharts", async () => {
  const stub = () => null;
  return {
    ResponsiveContainer: stub, AreaChart: stub, Area: stub, CartesianGrid: stub,
    Tooltip: stub, XAxis: stub, YAxis: stub, LineChart: stub, Line: stub,
  };
});

describe("AdSalesAnalyticsPanel leads", () => {
  it("shows leads and ordinary ad placements as separate figures", async () => {
    vi.spyOn(telegramAdSalesApi, "analyticsOverview").mockResolvedValue({
      summary: {
        currency: "USD", paidRevenue: "0", accountsReceivable: "0", upcomingPlacements: 2,
        adPlacementsCount: 7, leadDealsCount: 2, leadsCount: 123, slotFillRate: 0,
        averageCpm: "0", underpricingLoss: "0",
      },
      revenueSeries: { points: [] },
      inventory: { points: [] },
      channels: [],
      alerts: { items: [] },
    } as never);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AdSalesAnalyticsPanel selectedChannelIds={[]} />
      </QueryClientProvider>,
    );
    expect(await screen.findByText("123")).toBeTruthy();
    expect(screen.getByText("Leads")).toBeTruthy();
    expect(screen.getByText("Ad placements")).toBeTruthy();
    expect(screen.getByText("7")).toBeTruthy();
  });

  it("keeps rendering when an older API omits the leads fields", async () => {
    vi.spyOn(telegramAdSalesApi, "analyticsOverview").mockResolvedValue({
      summary: {
        currency: "USD", paidRevenue: "0", accountsReceivable: "0", upcomingPlacements: 2,
        slotFillRate: 0, averageCpm: "0", underpricingLoss: "0",
      },
      revenueSeries: { points: [] },
      inventory: { points: [] },
      channels: [],
      alerts: { items: [] },
    } as never);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AdSalesAnalyticsPanel selectedChannelIds={[]} />
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(2),
    );
    expect(screen.getByText("Leads")).toBeTruthy();
    expect(screen.getByText("Ad placements")).toBeTruthy();
  });
});
