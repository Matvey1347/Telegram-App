import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDashboardComparison, getDashboardSummary, type DashboardSummary } from "@/lib/api";
import AnalyticsRoute from "@/app/(internal)/(operations)/analytics/page";
import { currentCalendarMonthPeriod, currentCalendarWeekPeriod } from "../dashboard-period";
import { DashboardPage } from "../dashboard-page";

const design = vi.hoisted(() => ({ v2: true }));
const day = vi.hoisted(() => ({ failed: false }));
vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => design.v2 }));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@/providers/i18n-provider", () => ({ useI18n: () => ({ t: (key: string) => key }), useOptionalI18n: () => null }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w1" } }) }));
vi.mock("@/hooks/use-workspace-timezone", () => ({ useWorkspaceTimezone: () => "UTC" }));
vi.mock("@/providers/finance-display-provider", () => ({
  useFinanceDisplay: () => ({}),
  useFinanceValuationCurrency: () => undefined,
}));
vi.mock("./analytics-tests", () => ({ AnalyticsTests: () => null }));
// The calendar has its own tests; these are about the money and the moved blocks.
vi.mock("./use-day-calendar", () => ({
  useDayCalendar: () => ({ now: new Date(), timezone: "UTC", days: ["2026-12-22"], items: [], channels: [], ...day }),
}));
vi.mock("./day-board", () => ({ DayBoard: () => null }));
vi.mock("../dashboard-theories", () => ({ DashboardTheories: () => <p>Tests block</p> }));
vi.mock("@/lib/api", () => ({
  getDashboardSummary: vi.fn(),
  getDashboardComparison: vi.fn(),
  setDashboardRequestPrice: vi.fn(),
}));

const mix = { amount: "10", currency: "USD" };
const summary = (scale: number) => ({
  primaryCurrency: "USD",
  advertisingRevenueForPeriod: 1000 * scale,
  cashFlowForPeriod: { expenses: 1200 },
  accountBalances: [],
  totalBalancePrimary: 777,
  displayMoney: { financeMix: { investments: mix, reinvestments: mix, channelExpenses: mix, otherExpenses: mix } },
}) as unknown as DashboardSummary;

function show(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

beforeEach(() => {
  design.v2 = true;
  day.failed = false;
  const week = currentCalendarWeekPeriod();
  vi.mocked(getDashboardSummary).mockReset().mockImplementation(async (period) =>
    summary(period?.dateFrom === week.dateFrom && period.dateTo === week.dateTo ? 1 : 3));
  vi.mocked(getDashboardComparison).mockReset().mockRejectedValue(new Error("offline"));
});

describe("v2 Today", () => {
  it("shows this month's money over the picture, opens Analytics and leaves the heavy blocks there", async () => {
    show(<DashboardPage />);
    const hero = await screen.findByRole("link", { name: /Ad revenue this month/ });
    expect(hero).toHaveAttribute("href", "/analytics");
    expect(hero).toHaveTextContent(/3,000(?!\.).*Revenue minus expenses.*1,800(?!\.).*On all accounts.*777/);
    expect(getDashboardSummary).toHaveBeenCalledWith(currentCalendarMonthPeriod());
    expect(getDashboardComparison).not.toHaveBeenCalled();
    expect(screen.queryByText("To do")).not.toBeInTheDocument();
    expect(screen.queryByText("Today's schedule")).not.toBeInTheDocument();
  });

  it("says so when the day calendar could not be read", async () => {
    day.failed = true;
    show(<DashboardPage />);
    expect(await screen.findByText("Could not load the day calendar")).toBeInTheDocument();
  });

  it("leaves out the figures a member may not see", async () => {
    vi.mocked(getDashboardSummary).mockResolvedValue({ primaryCurrency: "USD", advertisingRevenueForPeriod: 50 } as DashboardSummary);
    show(<DashboardPage />);
    const hero = await screen.findByRole("link", { name: /Ad revenue this month/ });
    expect(hero).not.toHaveTextContent(/minus|accounts/);
  });
});

describe("v2 Analytics", () => {
  it("opens no classic blocks and offers only the period in the menu", async () => {
    design.v2 = true;
    show(<AnalyticsRoute />);
    expect(await screen.findByRole("heading", { name: "All spending" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Period" }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Current week", "Current month", "Custom period"]);
    expect(screen.queryByText("Tests block")).toBeNull();
  });
});
