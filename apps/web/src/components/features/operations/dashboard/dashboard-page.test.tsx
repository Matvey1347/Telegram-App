import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DashboardComparison } from "@telegram-system/shared";
import {
  getDashboardSummary,
  getDashboardComparison,
  getDashboardTheoryEvidence,
  getDashboardTheories,
  getDashboardIntakeTest,
  telegramChannelNetworksApi,
  completeDashboardTheory,
  type DashboardSummary,
} from "@/lib/api";
import DashboardRoute from "@/app/(internal)/page";
import { DashboardOverview } from "./dashboard-page";
import {
  currentCalendarMonthPeriod,
  currentCalendarWeekPeriod,
} from "./dashboard-period";

vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock("@/lib/api", () => ({
  getDashboardSummary: vi.fn(),
  getDashboardComparison: vi.fn(),
  getDashboardTheoryEvidence: vi.fn(),
  getDashboardTheories: vi.fn(),
  getDashboardIntakeTest: vi.fn(),
  telegramChannelNetworksApi: { listOptions: vi.fn() },
  completeDashboardTheory: vi.fn(),
  setDashboardRequestPrice: vi.fn(),
}));
const { display } = vi.hoisted(() => ({
  display: {
    currency: undefined as string | undefined,
    rates: undefined as unknown,
  },
}));
vi.mock("@/providers/finance-display-provider", () => ({
  useFinanceDisplay: () => display,
  useFinanceValuationCurrency: () => display.currency,
}));

const summary = {
  primaryCurrency: "UAH",
  activeSubscribersEstimate: 20,
  revenuePerActiveSubscriber: 123,
  incomeForPeriod: 2460,
  advertisingRevenueForPeriod: 2060,
  accountBalances: [],
} as unknown as DashboardSummary;
const metric = {
  earned: 100,
  unsubscribed: -10,
  reach24: 120,
  reach48: null,
  reach72: 300,
  requestPrice: 7,
  breakEvenInvestment: 70,
};
const comparison: DashboardComparison = {
  currency: "UAH",
  periods: ["2026-11-01", "2026-10-01", "2026-09-01"].map((from, index) => ({
    from,
    to: from.replace("-01", "-28"),
    overall: { ...metric, earned: 100 - index * 25 },
    channels: [
      { id: "ch1", title: "Postcard news", photoUrl: null, metrics: metric },
    ],
    sales: {
      sold: 5,
      internal: 2,
      external: 3,
      averageCheck: 20,
      repeatClients: 1,
    },
  })),
  postcardTheory: {
    selected: {
      from: "2026-11-01",
      to: "2026-11-30",
      channels: [
        {
          id: "ch1",
          title: "Postcard news",
          isPostcard: true,
          startSubscribers: 100,
          endSubscribers: 90,
          botJoined: 12,
          botLeft: 4,
          vpJoined: 40,
          vpLeft: 10,
          vpRequests: 50,
          vpViews: 5000,
          funnel: {
            change: -10,
            vpRemaining: 30,
            naturalChange: -40,
            viewsToRequests: 0.01,
            requestsToRemaining: 0.6,
            viewsToRemaining: 0.006,
            vpLeftShare: 0.25,
          },
        },
      ],
    },
    months: [],
  },
};
// The fixtures use November 2026 periods; the page derives its current period
// from "now". Pin it (Date only) so the suite does not depend on CI's clock.
afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-02T12:00:00.000Z"));
  vi.resetAllMocks();
  display.currency = undefined;
  display.rates = undefined;
  vi.mocked(getDashboardSummary).mockResolvedValue(summary);
  vi.mocked(getDashboardComparison).mockResolvedValue(comparison);
  vi.mocked(getDashboardTheoryEvidence).mockResolvedValue(
    comparison.postcardTheory.selected,
  );
  vi.mocked(getDashboardIntakeTest).mockResolvedValue({
    sample: 500,
    startedAt: null,
    channels: [],
    missing: [],
  });
  vi.mocked(getDashboardTheories).mockResolvedValue({
    canManage: true,
    tests: [],
  });
  vi.mocked(telegramChannelNetworksApi.listOptions).mockResolvedValue([
    { id: "n1", name: "Postcard grid", channels: [{ id: "ch1" }] },
  ]);
});
function page() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const app = () => (
    <QueryClientProvider client={client}>
      <DashboardRoute />
    </QueryClientProvider>
  );
  const result = render(app());
  return { ...result, rerenderPage: () => result.rerender(app()) };
}
describe("dashboard", () => {
  it("shows server-valued headline amounts and marks original balances with a missing rate", () => {
    render(<DashboardOverview data={{
      ...summary,
      displayMoney: {
        advertisingRevenue: { amount: "51.5", currency: "USD" },
        revenuePerActiveSubscriber: { amount: "3.075", currency: "USD" },
        accountBalance: [{ amount: "14", currency: "EUR", rateUnavailable: true }],
      },
    }} />);
    const sales = screen.getByRole("heading", {
      name: "Advertising sales revenue",
    });
    expect(sales.parentElement).toHaveTextContent("51.50 $");
    expect(
      screen.getByRole("heading", { name: "Revenue per active subscriber" })
        .parentElement,
    ).toHaveTextContent("3.08 $");
    expect(screen.getByRole("heading", { name: "Balance across all accounts" }).parentElement)
      .toHaveTextContent(/14\.00\s+€.*Exchange rate unavailable/);
    expect(screen.queryByText("Cash flow")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Investment and spending"),
    ).not.toBeInTheDocument();
  });

  it("loads new headline amounts when the display currency changes", async () => {
    display.currency = "UAH";
    vi.mocked(getDashboardSummary).mockImplementation(async (params) => ({
      ...summary,
      displayMoney: {
        advertisingRevenue: params?.displayCurrency === "USD"
          ? { amount: "51.5", currency: "USD" }
          : { amount: "2060", currency: "UAH" },
      },
    }));
    const result = page();
    await screen.findByText("2,060.00 ₴");
    display.currency = "USD";
    result.rerenderPage();
    expect(await screen.findByText("51.50 $")).toBeVisible();
    expect(getDashboardSummary).toHaveBeenLastCalledWith({
      ...currentCalendarMonthPeriod(),
      displayCurrency: "USD",
    });
    await waitFor(() => expect(getDashboardComparison).toHaveBeenLastCalledWith({
      ...currentCalendarMonthPeriod(),
      displayCurrency: "USD",
    }));
  });
  it("shows ad revenue as one number and keeps actual cash movement separate", () => {
    render(<DashboardOverview data={{
      ...summary,
      cashFlowForPeriod: { income: 500, expenses: 100, net: 400 },
    }} />);
    for (const title of ["Money received", "Net operating cash flow"])
      expect(screen.getByText(title)).toBeVisible();
    for (const removed of ["Confirmed placements", "Scheduled placements", "Unallocated cash", "Cash requiring review"])
      expect(screen.queryByText(removed)).toBeNull();
    expect(screen.getByText("By actual transaction dates, not placement dates. Excludes investments, transfers, and balance adjustments.")).toBeVisible();
  });

  it("explains the gap between ad revenue and cash received from ads", () => {
    const { rerender } = render(<DashboardOverview data={{
      ...summary,
      advertisingRevenueForPeriod: 8533.86,
      cashFlowForPeriod: { income: 7253.86, expenses: 0, net: 7253.86, advertising: 7253.86 },
    }} />);
    expect(screen.getByText("of which advertising")).toBeVisible();
    expect(screen.getByText(/The difference is payments received in another period/)).toBeVisible();
    rerender(<DashboardOverview data={{
      ...summary,
      advertisingRevenueForPeriod: 7253.86,
      cashFlowForPeriod: { income: 7253.86, expenses: 0, net: 7253.86, advertising: 7253.86 },
    }} />);
    expect(screen.queryByText(/The difference is payments received/)).toBeNull();
  });

  it("renders the thick sales mix ring for the selected period on the dashboard route", async () => {
    vi.mocked(getDashboardComparison).mockImplementation(async (period) => ({
      ...comparison,
      periods: comparison.periods.map((entry, index) =>
        index === 0 && period.dateFrom === currentCalendarWeekPeriod().dateFrom
          ? { ...entry, sales: null }
          : entry,
      ),
    }));
    page();
    const ring = await screen.findByRole("region", {
      name: "Where the ad was sold",
    });
    expect(within(ring).getByText("60%")).toBeVisible();
    expect(within(ring).getByText("40%")).toBeVisible();
    expect(ring.querySelectorAll('path[data-segment][stroke-width="26"]')).toHaveLength(2);
    expect(screen.queryByText("Other expense categories")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Current week" }));
    await waitFor(() => {
      expect(screen.queryByRole("region", {
        name: "Where the ad was sold",
      })).not.toBeInTheDocument();
    });
    expect(await screen.findByRole("row", { name: /Repeat clients/ })).toBeVisible();
  });

  it("renders the capital and spending rings from the selected headline on the dashboard route", async () => {
    vi.mocked(getDashboardSummary).mockResolvedValueOnce({
      ...summary,
      displayMoney: {
        financeMix: {
          investments: { amount: "75", currency: "USD" },
          reinvestments: { amount: "25", currency: "USD" },
          channelExpenses: { amount: "60", currency: "USD" },
          otherExpenses: { amount: "40", currency: "USD" },
        },
      },
    });
    page();
    const capital = await screen.findByRole("region", { name: "Capital contributions" });
    const spending = screen.getByRole("region", { name: "All spending" });
    for (const ring of [capital, spending]) {
      expect(ring.querySelectorAll('path[data-segment][stroke-width="26"]')).toHaveLength(2);
    }
    expect(within(capital).getByText("75%")).toBeVisible();
    expect(within(spending).getByText("60%")).toBeVisible();
    expect(screen.queryByText(/expense categories/i)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Current week" }));
    expect(await screen.findByRole("heading", { name: "Advertising sales revenue" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Capital contributions" })).toBeNull();
    expect(screen.queryByRole("region", { name: "All spending" })).toBeNull();
  });

  it("uses full calendar periods and loads all three comparison periods together", async () => {
    expect(currentCalendarMonthPeriod(new Date(2026, 1, 12, 15))).toEqual({
      dateFrom: "2026-02-01",
      dateTo: "2026-02-28",
    });
    expect(currentCalendarWeekPeriod(new Date(2026, 11, 2))).toEqual({
      dateFrom: "2026-11-30",
      dateTo: "2026-12-06",
    });
    page();
    await waitFor(() =>
      expect(getDashboardSummary).toHaveBeenCalledWith(
        currentCalendarMonthPeriod(),
      ),
    );
    expect(getDashboardComparison).toHaveBeenCalledWith(
      currentCalendarMonthPeriod(),
    );
    const comparisonHeading = await screen.findByRole("heading", {
      name: "Channel performance",
    });
    const section =
      comparisonHeading.closest("div.rounded-xl") ??
      comparisonHeading.parentElement!.parentElement!.parentElement!;
    expect(
      screen.getAllByRole("row", { name: /Unsubscribes/ }).length,
    ).toBeGreaterThan(0);
    const earned = within(section as HTMLElement).getAllByRole("row", {
      name: /Earned/,
    })[0];
    expect(earned).toHaveTextContent("+25.00");
    expect(
      screen.getAllByRole("row", { name: /Average reach · 48h/ })[0],
    ).toHaveTextContent("—");
    expect(
      screen.getByRole("row", { name: /Repeat clients/ }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Current week" }));
    await waitFor(() =>
      expect(getDashboardComparison).toHaveBeenLastCalledWith(
        currentCalendarWeekPeriod(),
      ),
    );
  });
  it("shows a measured subtotal with coverage and does not compare incomplete totals", async () => {
    vi.mocked(getDashboardComparison).mockResolvedValue({
      ...comparison,
      periods: comparison.periods.map((period, index) => ({
        ...period,
        overall: { ...period.overall, unsubscribed: index === 0 ? -15 : -10 },
        coverage: {
          unsubscribed: { measured: index === 0 ? 1 : 2, total: 2 },
          breakEvenInvestment: { measured: 2, total: 2 },
        },
      })),
    });
    page();
    const rows = await screen.findAllByRole("row", { name: /Unsubscribes/ });
    expect(rows[0]).toHaveTextContent("Measured 1/2");
    expect(rows[0]).toHaveTextContent("-15");
    expect(rows[0]).not.toHaveTextContent("-5");
  });
  it("shows historical evidence separately from explicit experiment success", async () => {
    page();
    expect(
      await screen.findByText(
        "No active experiment. Baseline observations for the first theory appear below.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("row", { name: /Postcard news Postcards/ }),
    ).toHaveTextContent("-10");
    const funnel = screen.getByRole("row", { name: /^Postcard news -40/ });
    expect(funnel).toHaveTextContent("5,000");
    expect(funnel).toHaveTextContent("1%");
    expect(funnel).toHaveTextContent("60%");
    expect(
      screen.queryByRole("button", { name: "Start experiment" }),
    ).not.toBeInTheDocument();
    vi.mocked(getDashboardTheories).mockResolvedValue({
      canManage: true,
      tests: [
        {
          id: "t",
          title: "Postcards",
          startedOn: "2026-11-01",
          endedOn: null,
          outcome: null,
        },
      ],
    });
    page();
    expect(await screen.findByText("In progress")).toBeInTheDocument();
    vi.mocked(completeDashboardTheory).mockResolvedValue({
      id: "t",
      title: "Postcards",
      startedOn: "2026-11-01",
      endedOn: "2026-11-30",
      outcome: "SUCCESS",
    });
    fireEvent.click(screen.getByRole("button", { name: "Successful" }));
    expect(
      await screen.findByText("Successful", { selector: "span" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Completed (1)" }),
    ).toBeInTheDocument();
  });
  it("shows the grid picture and opens its channels on click", async () => {
    page();
    const grid = await screen.findByRole("button", { name: /Postcard grid/ });
    expect(grid).toHaveTextContent("100");
    expect(grid).toHaveTextContent("Left (excl. VP joiners)");
    expect(grid).toHaveTextContent("Natural change");
    expect(grid).toHaveTextContent("-40");
    expect(grid).toHaveTextContent("50");
    expect(grid).toHaveTextContent("-10");
    expect(grid).toHaveTextContent("In the red after VP");
    expect(screen.queryByTestId("theory-network-channels")).toBeNull();
    fireEvent.click(grid);
    const channels = await screen.findByTestId("theory-network-channels");
    expect(channels).toHaveTextContent("Postcard news");
    expect(grid).toHaveAttribute("aria-expanded", "true");
  });
  it("shows summary errors without hiding the other sections", async () => {
    vi.mocked(getDashboardSummary)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(summary);
    page();
    const error = await screen.findByRole("alert");
    expect(error).toHaveTextContent("Could not load the dashboard");
    expect(
      screen.getByRole("heading", { name: "Theory experiments" }),
    ).toBeInTheDocument();
    fireEvent.click(within(error).getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByRole("heading", { name: "Advertising sales revenue" }),
    ).toBeInTheDocument();
  });
});
