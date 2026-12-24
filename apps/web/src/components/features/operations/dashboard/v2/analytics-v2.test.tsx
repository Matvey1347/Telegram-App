import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DashboardComparison } from "@telegram-system/shared";
import { getDashboardComparison, getDashboardSummary, type DashboardSummary } from "@/lib/api";
import { AnalyticsV2 } from "./analytics-v2";
import { requestsText } from "./analytics-money";

vi.mock("@/providers/finance-display-provider", () => ({
  useFinanceDisplay: () => ({}),
  useFinanceValuationCurrency: () => undefined,
}));
vi.mock("@/lib/api", () => ({ getDashboardSummary: vi.fn(), getDashboardComparison: vi.fn() }));

const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });
const summary = (mix = [300, 700, 50, 150]) => ({
  primaryCurrency: "USD",
  advertisingRevenueForPeriod: 400,
  cashFlowForPeriod: { expenses: 1000 },
  displayMoney: { financeMix: {
    channelExpenses: usd(mix[0]), otherExpenses: usd(mix[1]), investments: usd(mix[2]), reinvestments: usd(mix[3]),
  } },
}) as unknown as DashboardSummary;

/** Each channel gets a score from its share of leavers alone: the fewer, the higher. */
const channel = (index: number, left: number | null) => ({
  id: `c${index}`, title: `Channel ${index}`, photoUrl: null, avatarPresentation: null,
  metrics: { earned: null, unsubscribed: left, reach24: null, reach48: null, reach72: null, requestPrice: null, breakEvenInvestment: null },
  estimate: { startSubscribers: 1000, left: null, joined: null, observedDays: 1, totalDays: 1, reach: null },
});
const comparison = (now: number | null, before: number | null, channels = [channel(1, -10)]) => ({
  currency: "USD",
  periods: [
    { from: "2026-12-01", to: "2026-12-31", channels,
      overall: { unsubscribed: -1500, requestPrice: 2, breakEvenInvestment: 200 },
      botRequestConversion: { total: 1000, bot: 250, conversion: now, since: null } },
    { from: "2026-11-01", to: "2026-11-30", channels: [], overall: {},
      botRequestConversion: { total: 900, bot: 90, conversion: before, since: null } },
  ],
}) as unknown as DashboardComparison;

function show(node: ReactNode = <AnalyticsV2>{() => <p>Classic blocks</p>}</AnalyticsV2>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}
const block = async (name: string) => (await screen.findByRole("heading", { name })).closest("section")!;

beforeEach(() => {
  vi.mocked(getDashboardSummary).mockReset().mockResolvedValue(summary());
  vi.mocked(getDashboardComparison).mockReset().mockResolvedValue(comparison(0.25, 0.1));
});

describe("v2 Analytics", () => {
  it("opens with the result and what it is made of, not with the classic blocks", async () => {
    show();
    const card = await screen.findByRole("region", { name: "Revenue minus expenses" });
    await within(card).findByText("Unsubscribes");
    expect(card).toHaveTextContent(/−600\.00.*earned400\.00.*Expenses1,000\.00.*Unsubscribes1,500.*To win people back100 requests, 200\.00/);
    expect(screen.queryByText("Classic blocks")).toBeNull();
  });

  it("splits spending and capital with shares", async () => {
    show();
    expect(await block("All spending")).toHaveTextContent(/1,000\.00.*Channels300\.00 \$ 30%.*Everything else700\.00 \$ 70%/);
    expect(await block("Capital contributions")).toHaveTextContent(/200\.00.*Investments50\.00 \$ 25%.*Reinvestments150\.00 \$ 75%/);
  });

  it("shows no shares when a part is negative or there is nothing to split", async () => {
    vi.mocked(getDashboardSummary).mockResolvedValue(summary([0, 0, -50, 150]));
    show();
    for (const name of ["All spending", "Capital contributions"]) expect(await block(name)).not.toHaveTextContent("%");
  });

  it("leaves out money a member may not see", async () => {
    vi.mocked(getDashboardSummary).mockResolvedValue({ primaryCurrency: "USD" } as DashboardSummary);
    vi.mocked(getDashboardComparison).mockRejectedValue(new Error("offline"));
    show();
    expect(await screen.findByText("Could not load requests and channels")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Revenue minus expenses" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "All spending" })).toBeNull();
  });

  it.each([
    [0.25, 0.1, "15 pp above the previous period"],
    [0.1, 0.25, "15 pp below the previous period"],
    [0.1, 0.1, "same as the previous period"],
    [0.1, null, "no previous-period data"],
    [null, 0.1, "No join requests in the selected period."],
  ])("compares the bot share %s with %s", async (now, before, text) => {
    vi.mocked(getDashboardComparison).mockResolvedValue(comparison(now, before));
    show();
    expect(await block("Requests through the bot")).toHaveTextContent(text);
  });

  it("ranks the best four channels, opens the rest and skips channels without a score", async () => {
    const channels = [50, 10, 40, 20, 30].map((left, index) => channel(index + 1, -left));
    vi.mocked(getDashboardComparison).mockResolvedValue(comparison(0.2, 0.1, [...channels, channel(6, null)]));
    show();
    const ranking = within(await block("Where to send requests"));
    const names = () => ranking.getAllByRole("listitem").map((item) => item.textContent!.match(/Channel \d/)![0]);
    expect(names()).toEqual(["Channel 2", "Channel 4", "Channel 5", "Channel 3"]);
    const first = ranking.getAllByRole("listitem")[0];
    expect(first).toHaveTextContent(/best.*Views—Payback—Unsubscribes1%Replacement cost per 1,000—/);
    expect(first.querySelector("details")).not.toHaveAttribute("open");
    fireEvent.click(ranking.getByRole("button", { name: "All channels: 5" }));
    expect(names()).toHaveLength(5);
    expect(ranking.getAllByRole("listitem")[4]).toHaveTextContent("worst");
  });
});

it("declines the Russian word for requests", () => {
  expect([1, 2, 5, 2682].map((n) => requestsText(n, true).replace(/\s/g, " "))).toEqual(["1 заявка", "2 заявки", "5 заявок", "2 682 заявки"]);
});
