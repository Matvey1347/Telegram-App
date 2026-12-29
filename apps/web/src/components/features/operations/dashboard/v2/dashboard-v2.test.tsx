import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDashboardComparison, getDashboardSummary, type DashboardSummary } from "@/lib/api";
import AnalyticsRoute from "@/app/(internal)/(operations)/analytics/page";
import { currentCalendarMonthPeriod, currentCalendarWeekPeriod } from "../dashboard-period";
import { DashboardPage } from "../dashboard-page";

const design = vi.hoisted(() => ({ v2: true }));
const replace = vi.hoisted(() => vi.fn());
const day = vi.hoisted(() => ({ failed: false }));
const calendarSkip = vi.hoisted(() => vi.fn());
const calendarClock = vi.hoisted(() => ({ now: "2026-12-22T11:00:00Z" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => design.v2 }));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@/providers/i18n-provider", () => ({ useI18n: () => ({ t: (key: string) => key }), useOptionalI18n: () => null }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w1" } }) }));
vi.mock("@/hooks/use-workspace-timezone", () => ({ useWorkspaceTimezone: () => "UTC" }));
vi.mock("@/providers/finance-display-provider", () => ({
  useFinanceDisplay: () => ({}),
  useFinanceValuationCurrency: () => undefined,
}));
// The calendar has its own tests; these are about the money and the moved blocks.
vi.mock("./use-day-calendar", () => ({
  useDayCalendar: (_skip: number, selected: string | null) => { calendarSkip(selected); return { now: new Date(calendarClock.now), timezone: "UTC", days: [selected ?? calendarClock.now.slice(0, 10)], items: [], channels: [], ...day }; },
}));
vi.mock("./day-board", () => ({ DayBoard: ({ onNavigate }: { onNavigate: (day: string) => void }) => <>{day.failed && <p>Could not load the day calendar</p>}<button onClick={() => onNavigate("2026-11-18")}>Past date</button><button onClick={() => onNavigate("2027-01-03")}>Future date</button></> }));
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
  calendarClock.now = "2026-12-22T11:00:00Z";
  const week = currentCalendarWeekPeriod();
  vi.mocked(getDashboardSummary).mockReset().mockImplementation(async (period) =>
    summary(period?.dateFrom === week.dateFrom && period.dateTo === week.dateTo ? 1 : 3));
  vi.mocked(getDashboardComparison).mockReset().mockRejectedValue(new Error("offline"));
});

describe("v2 Today", () => {
  it("loads the selected historical date", () => {
    show(<DashboardPage />);
    fireEvent.click(screen.getByRole("button", { name: "Past date" }));
    expect(calendarSkip).toHaveBeenLastCalledWith("2026-11-18");
  });
  it("returns the PWA board to today after midnight", () => {
    calendarClock.now = "2026-12-22T23:59:00Z";
    calendarSkip.mockClear();
    const view = show(<DashboardPage />);
    fireEvent.click(screen.getByRole("button", { name: "Past date" }));
    expect(calendarSkip).toHaveBeenLastCalledWith("2026-11-18");
    calendarClock.now = "2026-12-23T00:01:00Z";
    view.rerender(<QueryClientProvider client={new QueryClient()}><DashboardPage /></QueryClientProvider>);
    expect(calendarSkip).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByRole("button", { name: "Future date" }));
    expect(calendarSkip).toHaveBeenLastCalledWith("2027-01-03");
    calendarClock.now = "2026-12-24T00:01:00Z";
    view.rerender(<QueryClientProvider client={new QueryClient()}><DashboardPage /></QueryClientProvider>);
    expect(calendarSkip).toHaveBeenLastCalledWith(null);
  });
  it("shows this month's money without links to analytics", async () => {
    show(<DashboardPage />);
    const hero = (await screen.findByText("Ad revenue this month")).parentElement!;
    expect(hero).toHaveTextContent(/3,000(?!\.).*Revenue minus expenses.*1,800(?!\.).*On all accounts.*777/);
    expect(screen.queryByRole("link", { name: /analytics/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.queryByRole("menuitem", { name: "Analytics" })).toBeNull();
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
    const hero = (await screen.findByText("Ad revenue this month")).parentElement!;
    expect(hero).not.toHaveTextContent(/minus|accounts/);
  });
});

describe("classic Analytics", () => {
  it("returns saved new-design users from analytics to Today", () => {
    show(<AnalyticsRoute />);
    expect(replace).toHaveBeenCalledWith("/");
    expect(screen.queryByText("Tests block")).toBeNull();
  });
  it.each(["Current week", "Current month", "Custom period"])("keeps the classic dashboard: %s", async (period) => {
    design.v2 = false;
    const classic = show(<DashboardPage />);
    fireEvent.click(screen.getByRole("button", { name: period }));
    await waitFor(() => expect(classic.container).toHaveTextContent("777"));
    await screen.findByText("Could not load period comparison");
    const blocks = classic.container.lastElementChild!.textContent;
    classic.unmount();

    design.v2 = false;
    const analytics = show(<AnalyticsRoute />);
    fireEvent.click(screen.getByRole("button", { name: period }));
    await waitFor(() => expect(analytics.container).toHaveTextContent("777"));
    await screen.findByText("Could not load period comparison");
    expect(analytics.container.lastElementChild!.textContent).toBe(blocks);
    expect(blocks).toContain("Tests block");
  });
});
