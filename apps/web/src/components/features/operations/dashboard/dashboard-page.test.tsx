import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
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
  setDashboardRequestPrice,
  getDashboardTheoryEvidence,
  getDashboardTheories,
  getDashboardIntakeTest,
  telegramChannelNetworksApi,
  completeDashboardTheory,
  setDashboardTheoryStart,
  type DashboardSummary,
} from "@/lib/api";
import DashboardRoute from "@/app/(internal)/page";
import { DashboardOverview } from "./dashboard-page";
import { channelRecovery, operatingResult } from "./dashboard-cash-difference";
import { I18nProvider } from "@/providers/i18n-provider";
import {
  currentCalendarMonthPeriod,
  currentCalendarWeekPeriod,
} from "./dashboard-period";

vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/",
}));
vi.mock("@/lib/api", () => ({
  getDashboardSummary: vi.fn(),
  getDashboardComparison: vi.fn(),
  getDashboardTheoryEvidence: vi.fn(),
  getDashboardTheories: vi.fn(),
  getDashboardIntakeTest: vi.fn(),
  telegramChannelNetworksApi: { listOptions: vi.fn() },
  completeDashboardTheory: vi.fn(),
  setDashboardTheoryStart: vi.fn(),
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

const vp = { id: "v", title: "ВП только в Листівках", startedOn: "2026-11-12", endedOn: null, outcome: null };
const summary = {
  primaryCurrency: "UAH",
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
          departures: 68,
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
    sample: 100, since: "2026-12-27T10:00:00.000Z",
    startedAt: null,
    channels: [],
    missing: [],
  });
  vi.mocked(getDashboardTheories).mockResolvedValue({
    canManage: true,
    vpTestId: vp.id,
    tests: [{ ...vp, id: "other", title: "Other", startedOn: "2026-11-30" }, vp],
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
  it("places bot conversion fourth in the responsive headline grid", async () => {
    vi.mocked(getDashboardSummary).mockResolvedValueOnce({ ...summary, cashFlowForPeriod: { income: 100, expenses: 0, net: 100, advertising: 100 } });
    page();
    const card = (await screen.findByRole("heading", { name: "Bot request conversion" })).parentElement;
    const grid = screen.getByRole("heading", { name: "Advertising sales revenue" }).parentElement!.parentElement!;
    expect(grid.children[3]).toBe(card);
    expect(grid).toHaveClass("grid-cols-1", "md:grid-cols-2", "xl:grid-cols-4");
  });

  it("shows server-valued headline amounts and marks original balances with a missing rate", () => {
    render(<DashboardOverview data={{
      ...summary,
      displayMoney: {
        advertisingRevenue: { amount: "51.5", currency: "USD" },
        accountBalance: [{ amount: "14", currency: "EUR", rateUnavailable: true }],
      },
    }} />);
    const sales = screen.getByRole("heading", {
      name: "Advertising sales revenue",
    });
    expect(sales.parentElement).toHaveTextContent("51.50 $");
    expect(screen.queryByText(/Revenue per active subscriber/)).toBeNull();
    expect(screen.getByRole("heading", { name: "Balance across all accounts" }).parentElement)
      .toHaveTextContent(/14\s+€.*Exchange rate unavailable/);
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
    await screen.findByText("2,060 ₴");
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
  const cashData = (earned: number, expenses: number) => ({
    ...summary,
    advertisingRevenueForPeriod: earned,
    cashFlowForPeriod: { income: 9999, expenses, net: 9999 - expenses, advertising: 1 },
  });
  const comparisonPeriod = (overall: Partial<DashboardComparison["periods"][number]["overall"]>) => ({
    ...comparison.periods[0],
    overall: { ...comparison.periods[0].overall, ...overall },
  });

  it("shows earned minus spent as one big result with the formula in a modal", () => {
    render(<DashboardOverview data={cashData(7500, 13000)} />);
    const big = screen.getByTestId("cash-difference");
    expect(big).toHaveTextContent("-5,500 ₴");
    expect(big.className).toContain("text-rose-300");
    const card = screen.getByTestId("operating-cash-flow");
    expect(within(card).getByText("Money spent")).toBeVisible();
    expect(within(card).getByText("Ad revenue earned")).toBeVisible();
    for (const gone of ["Money received", "Net operating cash flow", "of which advertising", "Difference"])
      expect(screen.queryByText(gone)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "How the result is calculated" }));
    expect(within(screen.getByRole("dialog")).getByText(/Result = ad revenue earned − expenses/)).toBeVisible();
  });

  it("shows a positive result in green", () => {
    render(<DashboardOverview data={cashData(9000, 4000)} />);
    expect(screen.getByTestId("cash-difference")).toHaveTextContent("+5,000 ₴");
    expect(screen.getByTestId("cash-difference").className).toContain("text-emerald-300");
  });

  it("computes the result as ad revenue earned minus expenses", () => {
    expect(operatingResult({ advertisingRevenueForPeriod: 7500, cashFlowForPeriod: { income: 0, expenses: 13000, net: 0 } })).toBe(-5500);
    expect(operatingResult({ advertisingRevenueForPeriod: 100, cashFlowForPeriod: undefined })).toBeNull();
    expect(operatingResult({ advertisingRevenueForPeriod: undefined, cashFlowForPeriod: { income: 0, expenses: 1, net: 0 } })).toBeNull();
  });

  it("estimates unsubscribes and the inflow needed to restore the channel", () => {
    expect(channelRecovery({ unsubscribed: -40, requestPrice: 10, breakEvenInvestment: 300 })).toEqual({ unsubscribed: 40, requests: 30, cost: 300 });
    expect(channelRecovery({ unsubscribed: -5, requestPrice: null, breakEvenInvestment: null })).toEqual({ unsubscribed: 5, requests: null, cost: null });
    expect(channelRecovery({ unsubscribed: -5, requestPrice: 0, breakEvenInvestment: 300 })).toEqual({ unsubscribed: 5, requests: null, cost: null });
    expect(channelRecovery({ unsubscribed: -5, requestPrice: 0, breakEvenInvestment: 0 })?.requests).toBeNull();
    expect(channelRecovery({ unsubscribed: null, requestPrice: 10, breakEvenInvestment: null })).toBeNull();
    expect(channelRecovery(undefined)).toBeNull();
  });

  it("renders unsubscribes and the amount to restore, or an explicit no-data note", () => {
    const { rerender } = render(<DashboardOverview data={cashData(7500, 13000)} comparison={comparisonPeriod({ unsubscribed: -40, requestPrice: 10, breakEvenInvestment: 300 })} />);
    const card = screen.getByTestId("operating-cash-flow");
    expect(within(card).getByText("Unsubscribes")).toBeVisible();
    expect(screen.getByTestId("recovery-unsubscribed")).toHaveTextContent("40");
    expect(screen.getByTestId("recovery-requests")).toHaveTextContent("30");
    rerender(<DashboardOverview data={cashData(7500, 13000)} comparison={comparisonPeriod({ unsubscribed: null })} />);
    expect(screen.getByTestId("recovery-unsubscribed")).toHaveTextContent("No data");
  });

  it("shows server-valued amounts in the display currency, never raw primary-currency numbers", () => {
    render(<DashboardOverview data={{
      ...cashData(7500, 13000),
      primaryCurrency: "UAH",
      displayMoney: {
        advertisingRevenue: { amount: "180", currency: "USD" },
        cashFlow: { income: { amount: "1", currency: "USD" }, expenses: { amount: "312", currency: "USD" }, net: { amount: "0", currency: "USD" } },
      },
    } as unknown as DashboardSummary} comparison={comparisonPeriod({ unsubscribed: -40, requestPrice: 10, breakEvenInvestment: 300 })} comparisonCurrency="USD" />);
    const card = screen.getByTestId("operating-cash-flow");
    expect(card).toHaveTextContent("312 $");
    expect(card).toHaveTextContent("180 $");
    expect(card).not.toHaveTextContent("13,000");
    expect(screen.getByTestId("cash-difference")).toHaveTextContent("-132 $");
  });

  it("labels the refill estimate with the comparison currency, not the primary one", () => {
    render(<DashboardOverview data={{ ...cashData(7500, 13000), primaryCurrency: "UAH" }} comparison={comparisonPeriod({ unsubscribed: -40, requestPrice: 10, breakEvenInvestment: 300 })} comparisonCurrency="USD" />);
    expect(screen.getByTestId("recovery-requests")).toHaveTextContent("300 $");
    expect(screen.getByTestId("recovery-requests")).not.toHaveTextContent("₴");
  });

  it("shows the refill estimate as no-data for a zero request price, never Infinity or NaN", () => {
    render(<DashboardOverview data={cashData(7500, 13000)} comparison={comparisonPeriod({ unsubscribed: -40, requestPrice: 0, breakEvenInvestment: 300 })} />);
    expect(screen.getByTestId("recovery-unsubscribed")).toHaveTextContent("40");
    expect(screen.getByTestId("recovery-requests")).toHaveTextContent("No data");
    expect(screen.getByTestId("operating-cash-flow")).not.toHaveTextContent(/Infinity|NaN/);
  });

  it("recomputes the refill estimate after the saved request price changes", async () => {
    let price = 10;
    vi.mocked(setDashboardRequestPrice).mockImplementation(async (next) => {
      price = next.amount;
      return next;
    });
    vi.mocked(getDashboardSummary).mockImplementation(async () => ({
      ...cashData(7500, 13000),
      canEditDashboardRequestPrice: true,
      dashboardRequestPrice: { amount: price, currency: "USD" },
    }));
    vi.mocked(getDashboardComparison).mockImplementation(async () => ({
      ...comparison,
      periods: comparison.periods.map((entry, index) =>
        index === 0 ? comparisonPeriod({ unsubscribed: -40, requestPrice: price, breakEvenInvestment: 300 }) : entry,
      ),
    }));
    page();
    expect(await screen.findByText(/≈ 30 requests/)).toBeVisible();
    const input = await screen.findByDisplayValue("10");
    fireEvent.change(input, { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/≈ 15 requests/)).toBeVisible();
  });

  it("labels the card in Russian", () => {
    render(
      <I18nProvider initialLocale="ru">
        <DashboardOverview data={cashData(7500, 13000)} comparison={comparisonPeriod({ unsubscribed: -40, requestPrice: 10, breakEvenInvestment: 300 })} />
      </I18nProvider>,
    );
    const card = screen.getByTestId("operating-cash-flow");
    for (const text of ["Расходы", "Заработано с рекламы", "Отписки"]) expect(within(card).getByText(text)).toBeVisible();
    expect(screen.getByTestId("recovery-requests")).toHaveTextContent("30");
    fireEvent.click(screen.getByRole("button", { name: "Как считается результат" }));
    expect(within(screen.getByRole("dialog")).getByText(/Результат = заработано с рекламы − расходы/)).toBeVisible();
  });

  it("omits the advertising sales block while retaining channel performance", async () => {
    page();
    expect(await screen.findByRole("heading", { name: "Channel performance" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Advertising sales" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Where the ad was sold" })).not.toBeInTheDocument();
    expect(screen.queryByRole("row", { name: /Repeat clients/ })).not.toBeInTheDocument();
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
    expect(earned).toHaveTextContent("+25 ₴");
    expect(
      screen.getAllByRole("row", { name: /Average reach · 48h/ })[0],
    ).toHaveTextContent("—");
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
  it("uses the saved VP start through today and reloads after correction", async () => {
    vi.mocked(setDashboardTheoryStart).mockResolvedValue({ ...vp, startedOn: "2026-11-16" });
    page();
    await screen.findByRole("heading", { name: "Cross-promotion only in Listivky" });
    expect(getDashboardTheoryEvidence).toHaveBeenCalledWith({dateFrom: "2026-11-12"});
    fireEvent.click(screen.getByRole("button", {name: "Select Start date"}));
    fireEvent.click(screen.getByRole("button", {name: "16"}));
    fireEvent.click(screen.getByRole("button", {name: "Save start"}));
    await waitFor(() => expect(getDashboardTheoryEvidence).toHaveBeenCalledWith({dateFrom: "2026-11-16"}));
    expect(setDashboardTheoryStart).toHaveBeenCalledWith("v", "2026-11-16");
  });
  it("shows both Russian test names to a viewer without date controls", async () => {
    vi.mocked(getDashboardTheories).mockResolvedValue({ canManage: false, tests: [vp] });
    const provider = await import("@/providers/i18n-provider");
    const locale = vi.spyOn(provider, "useOptionalI18n").mockReturnValue({locale:"ru", t: (key: string) => key} as ReturnType<typeof provider.useOptionalI18n>);
    try {
      page();
      await screen.findByRole("heading", {name:"ВП только в Листівках"});
      expect(screen.getByText("Тест: впуск 100 заявок")).toBeInTheDocument();
      expect(screen.getByText("Тест: текущий 1")).toBeInTheDocument();
      expect(screen.queryByText("Сохранить начало")).toBeNull();
    } finally { locale.mockRestore(); }
  });
  it("shows no explanations, tables or history in the experiments card", async () => {
    page();
    await screen.findByRole("heading", { name: "Test: Admit 100 requests" });
    for (const gone of [/No active experiment/, /Monthly history/, /Without VP/, /Postcard-only cross-promotion/])
      expect(screen.queryByText(gone)).toBeNull();
    expect(screen.queryByRole("row", { name: /Postcard news Postcards/ })).toBeNull();
  });
  it("opens the channels, dates and result of an experiment on click", async () => {
    page();
    const grid = await screen.findByRole("button", { name: /Postcard grid/ });
    expect(grid).not.toBeVisible();
    expect(screen.getByText("Save start")).not.toBeVisible();
    fireEvent.click(screen.getByText("Dates, result and channels"));
    expect(grid).toBeVisible();
    expect(screen.getByText("Save start")).toBeVisible();
  });
  it("completes the selected experiment", async () => {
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
  it("moves the default end date to the new day over midnight and submits it", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-12-02T23:59:30.000Z"));
    vi.mocked(getDashboardTheories).mockResolvedValue({ canManage: true, tests: [vp] });
    vi.mocked(completeDashboardTheory).mockResolvedValue({ ...vp, endedOn: "2026-12-03", outcome: "SUCCESS" });
    page();
    const button = await screen.findByRole("button", { name: "Successful" });
    expect(screen.getByText(/— 2026-12-02$/)).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(screen.getByText(/— 2026-12-03$/)).toBeInTheDocument();
    fireEvent.click(button);
    await waitFor(() => expect(completeDashboardTheory).toHaveBeenCalledWith("v", { endedOn: "2026-12-03", outcome: "SUCCESS" }));
  });
  it("keeps VP totals off other completed theories", async () => {
    vi.mocked(getDashboardTheories).mockResolvedValue({ canManage: true, vpTestId: "v", tests: [
      { ...vp, id: "other", title: "Other experiment", endedOn: "2026-11-25" },
      { ...vp, endedOn: "2026-11-30" },
    ] });
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Completed (2)" }));
    expect(await screen.findByRole("heading", { name: "Other experiment" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Cross-promotion results" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Other experiment ·/ }));
    fireEvent.click(screen.getByRole("option", { name: /ВП только в Листівках/ }));
    expect(await screen.findByRole("region", { name: "Cross-promotion results" })).toBeInTheDocument();
  });
  it("offers every running theory under its own name, the VP one first", async () => {
    vi.mocked(getDashboardTheories).mockResolvedValue({ canManage: true, vpTestId: "v", tests: [
      { ...vp, id: "other", title: "Reopened experiment", startedOn: "2026-11-20" }, vp,
    ] });
    page();
    expect(await screen.findByRole("heading", { name: "Cross-promotion only in Listivky" })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: /ВП только в Листівках ·/ }));
    fireEvent.click(screen.getByRole("option", { name: /Reopened experiment/ }));
    expect(await screen.findByRole("heading", { name: "Reopened experiment" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Cross-promotion only in Listivky" })).toBeNull();
  });
  it("loads VP totals for the experiment period independently of the dashboard range", async () => {
    vi.mocked(getDashboardTheoryEvidence).mockResolvedValue({
      ...comparison.postcardTheory.selected,
      periodReport: { views: 1000, leads: 10, left: 3, cost: 420, currency: "UAH",
        viewsEstimated: false, viewsEstimateHours: null, viewsReason: null, leadsReason: null,
        leftReason: null, costReason: null, costPerLead: 42, costPerView: 0.42, costPerThousandViews: 420 },
    });
    page();
    expect(await screen.findByRole("region", { name: "Cross-promotion results" })).toHaveTextContent("1,000");
    expect(getDashboardTheoryEvidence).toHaveBeenCalledWith({ dateFrom: "2026-11-12" });
  });
  it("shows the grid picture and opens its channels on click", async () => {
    page();
    const grid = await screen.findByRole("button", { name: /Postcard grid/ });
    expect(grid).toHaveTextContent("100");
    expect(grid).toHaveTextContent("Unsubscribed on complete days68");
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
    expect(channels).toHaveTextContent("Unsubscribed on complete days68");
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
