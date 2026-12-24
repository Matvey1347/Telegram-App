import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
vi.mock("./analytics-investors", () => ({ AnalyticsInvestors: () => null }));
// The calendar has its own tests; these are about the money and the moved blocks.
vi.mock("./use-day-calendar", () => ({
  useDayCalendar: () => ({ now: new Date(), timezone: "UTC", days: ["2026-12-22"], items: [], channels: [], ...day }),
}));
vi.mock("./day-board", () => ({ DayBoard: () => null }));
vi.mock("../dashboard-theories", () => ({ DashboardTheories: () => <p>Tests block</p> }));
vi.mock("@/lib/api", () => ({
  getDashboardSummary: vi.fn(),
  getDashboardComparison: vi.fn(),
  getDashboardTodos: vi.fn(async () => ({ items: [], total: 0 })),
  telegramSystemBotApi: { connection: vi.fn() },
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
    expect(await screen.findByRole("heading", { name: "To do" })).toBeInTheDocument();
    expect(screen.queryByText("Today's schedule")).not.toBeInTheDocument();
  });

  it("keeps the to-do list when the day calendar could not be read", async () => {
    day.failed = true;
    show(<DashboardPage />);
    expect(await screen.findByText("Could not load the day calendar")).toBeInTheDocument();
    expect(await screen.findByText("All done.")).toBeInTheDocument();
  });

  it("leaves out the figures a member may not see", async () => {
    vi.mocked(getDashboardSummary).mockResolvedValue({ primaryCurrency: "USD", advertisingRevenueForPeriod: 50 } as DashboardSummary);
    show(<DashboardPage />);
    const hero = await screen.findByRole("link", { name: /Ad revenue this month/ });
    expect(hero).not.toHaveTextContent(/minus|accounts/);
  });
});

describe("v2 Analytics", () => {
  it.each(["Current week", "Current month", "Custom period"])("keeps every classic block with the same figures in the detailed view: %s", async (period) => {
    design.v2 = false;
    const classic = show(<DashboardPage />);
    fireEvent.click(screen.getByRole("button", { name: period }));
    await waitFor(() => expect(classic.container).toHaveTextContent("777"));
    await screen.findByText("Could not load period comparison");
    const blocks = classic.container.lastElementChild!.textContent;
    classic.unmount();

    design.v2 = true;
    const analytics = show(<AnalyticsRoute />);
    for (const item of [period, "Detailed data"]) {
      fireEvent.click(screen.getByRole("button", { name: "Period and details" }));
      fireEvent.click(screen.getByRole("menuitem", { name: item }));
    }
    await waitFor(() => expect(analytics.container).toHaveTextContent("777"));
    await screen.findByText("Could not load period comparison");
    expect(analytics.container.firstElementChild!.lastElementChild!.textContent).toBe(blocks);
    expect(blocks).toContain("Tests block");
    fireEvent.click(screen.getByRole("button", { name: "Back to analytics" }));
    expect(screen.getByRole("heading", { name: "All spending" })).toBeVisible();
  });
});
