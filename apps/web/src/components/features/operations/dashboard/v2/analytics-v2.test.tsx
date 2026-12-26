import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DashboardComparison, DisplayMoney } from "@telegram-system/shared";
import { getDashboardComparison, getDashboardSummary, memberFinanceApi, workspaceMembersApi, type DashboardSummary, type WorkspaceInfo, type WorkspaceMember } from "@/lib/api";
import type { MemberFinanceSummary } from "@/lib/api-types/core";
import { NewDesignNavigation } from "@/components/navigation/new-design-context";
import { AppShellWorkspaceContext } from "@/providers/app-shell-workspace";
import { AnalyticsV2 } from "./analytics-v2";
import { requestsText } from "./analytics-money";

vi.mock("@/providers/finance-display-provider", () => ({
  useFinanceDisplay: () => ({ rates: [{ baseCurrency: "CNY", targetCurrency: "UAH", rate: "6" }] }),
  useFinanceValuationCurrency: () => undefined,
}));
vi.mock("./analytics-tests", () => ({ AnalyticsTests: () => null }));
vi.mock("@/lib/api", () => ({ getDashboardSummary: vi.fn(), getDashboardComparison: vi.fn(), memberFinanceApi: { summaries: vi.fn() }, workspaceMembersApi: { list: vi.fn() } }));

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

/** The two answers the team page is built from: the people and their all-time capital, reinvested profit included. */
function investors(amounts: Record<string, number>, { hidden = [] as string[], shown }: { hidden?: string[]; shown?: (total: number) => DisplayMoney } = {}) {
  const names = Object.keys(amounts);
  vi.mocked(workspaceMembersApi.list).mockResolvedValue(names.map((name) =>
    ({ id: name, isHidden: hidden.includes(name), user: { id: name, name, email: `${name}@example.test` } })) as unknown as WorkspaceMember[]);
  vi.mocked(memberFinanceApi.summaries).mockResolvedValue(names.map((name) => ({
    memberId: name, primaryCurrency: "USD", investments: { total: amounts[name] },
    ...(shown && { displayMoney: { investedTotal: shown(amounts[name]) } }),
  })) as unknown as MemberFinanceSummary[]);
}

const page = <AnalyticsV2>{() => <p>Classic blocks</p>}</AnalyticsV2>;
function show(node: ReactNode = page, permissionKeys = ["dashboard.view", "finance.view"], client = newClient()) {
  const access = { isOwner: false, featureIds: ["dashboard", "finance", "members"], permissionKeys };
  const workspace = { id: "w1", name: "W", role: "member", access } as unknown as WorkspaceInfo;
  return render(<QueryClientProvider client={client}>
    <AppShellWorkspaceContext.Provider value={{ workspaceId: "w1", availableWorkspaces: [workspace], onSwitchWorkspace: vi.fn() }}>
      {node}
    </AppShellWorkspaceContext.Provider>
  </QueryClientProvider>);
}
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const block = async (name: string) => (await screen.findByRole("heading", { name })).closest("section")!;

beforeEach(() => {
  vi.mocked(getDashboardSummary).mockReset().mockResolvedValue(summary());
  vi.mocked(getDashboardComparison).mockReset().mockResolvedValue(comparison(0.25, 0.1));
  vi.mocked(workspaceMembersApi.list).mockReset();
  vi.mocked(memberFinanceApi.summaries).mockReset();
  investors({});
});

describe("v2 Analytics", () => {
  it("opens with the result and what it is made of, not with the classic blocks", async () => {
    show();
    const card = await screen.findByRole("region", { name: "Revenue minus expenses" });
    await within(card).findByText("Unsubscribes");
    expect(card).toHaveTextContent(/−600 \$.*earned400 \$.*Expenses1,000 \$.*Unsubscribes1,500.*To win people back100 requests, 200 \$/);
    expect(screen.queryByText("Classic blocks")).toBeNull();
  });

  it("splits spending and capital with shares", async () => {
    show();
    expect(await block("All spending")).toHaveTextContent(/1,000 \$.*Channels300 \$ 30%.*Everything else700 \$ 70%/);
    expect(await block("Capital contributions")).toHaveTextContent(/200 \$.*Investments50 \$ 25%.*Reinvestments150 \$ 75%/);
  });

  it("says who invested how much for all time and leads to the team", async () => {
    investors({ Ann: 1000.5, Bob: 2000, Eve: 0, Hid: 500 }, { hidden: ["Hid"] });
    show();
    const row = await screen.findByRole("link", { name: /Who invested how much/ });
    expect(row).toHaveAttribute("href", "/workspace-members");
    expect(row).toHaveTextContent(/all time3,000\.5 \$/);
    expect(within(row).getByRole("img", { name: "Bob, Ann" })).toBeVisible();
  });

  it("adds up the amounts the team page shows in the chosen currency", async () => {
    investors({ Ann: 10, Bob: 20 }, { shown: (total) => ({ amount: String(total * 41.5), currency: "UAH" }) });
    show();
    expect(await screen.findByRole("link", { name: /Who invested how much/ })).toHaveTextContent(/all time1,245 ₴/);
  });

  it.each([["0.015", "0.04"], ["0.014", "0.02"], ["18102.385", "36,204.78"], ["1.004999999999999", "2"]])("rounds each investor's %s like the team page before adding", async (amount, total) => {
    investors({ Ann: 1, Bob: 1 }, { shown: () => ({ amount, currency: "UAH" }) });
    show();
    expect(await screen.findByRole("link", { name: /Who invested how much/ })).toHaveTextContent(`all time${total} ₴`);
  });

  it("converts each investor's yuan like the team page before rounding", async () => {
    investors({ Ann: 1, Bob: 1 }, { shown: () => ({ amount: "0.014", currency: "CNY" }) });
    show();
    expect(await screen.findByRole("link", { name: /Who invested how much/ })).toHaveTextContent("all time0.16 ₴");
  });

  it("keeps /new when the investors row opens the team page", async () => {
    investors({ Ann: 1000 });
    show(<NewDesignNavigation active>{page}</NewDesignNavigation>);
    expect(await screen.findByRole("link", { name: /Who invested how much/ })).toHaveAttribute("href", "/new/workspace-members");
  });

  it("does not ask for the investors for a role that may only add finance records", async () => {
    investors({ Ann: 1000 });
    show(page, ["dashboard.view", "finance.create"]);
    await block("Capital contributions");
    expect(memberFinanceApi.summaries).not.toHaveBeenCalled();
    expect(workspaceMembersApi.list).not.toHaveBeenCalled();
    expect(screen.queryByText("Who invested how much")).toBeNull();
  });

  it("hides investors that were loaded before finance.view was taken away", async () => {
    investors({ Ann: 1000 });
    const client = newClient();
    const before = show(page, ["dashboard.view", "finance.view"], client);
    await screen.findByText("Who invested how much");
    before.unmount();
    show(page, ["dashboard.view", "finance.create"], client);
    await block("Capital contributions");
    expect(screen.queryByText("Who invested how much")).toBeNull();
  });

  it("keeps cents and says when the investors fail to load", async () => {
    vi.mocked(getDashboardSummary).mockResolvedValue(summary([300.25, 700, 50, 150]));
    vi.mocked(memberFinanceApi.summaries).mockRejectedValue(new Error("offline"));
    show();
    expect(await block("All spending")).toHaveTextContent(/1,000\.25 \$.*300\.25 \$/);
    expect(await screen.findByText("Could not load who invested how much")).toBeVisible();
  });

  it("shows no shares when a part is negative or there is nothing to split", async () => {
    vi.mocked(getDashboardSummary).mockResolvedValue(summary([0, 0, -50, 150]));
    show();
    for (const name of ["All spending", "Capital contributions"]) expect(await block(name)).not.toHaveTextContent("%");
  });

  it("shows no financial card without finance access although channel figures load", async () => {
    vi.mocked(getDashboardSummary).mockResolvedValue({ availableWidgetIds: ["channelMetrics"] } as unknown as DashboardSummary);
    show();
    await block("Where to send requests");
    expect(screen.queryByRole("region", { name: "Revenue minus expenses" })).toBeNull();
    expect(screen.queryByText("To win people back")).toBeNull();
    expect(screen.queryByRole("heading", { name: "All spending" })).toBeNull();
    expect(memberFinanceApi.summaries).not.toHaveBeenCalled();
    expect(workspaceMembersApi.list).not.toHaveBeenCalled();
  });

  it("shows no bot block without traffic access instead of claiming zero requests", async () => {
    const denied = comparison(null, null);
    denied.periods.forEach((period) => { period.botRequestConversion = null; });
    vi.mocked(getDashboardComparison).mockResolvedValue(denied);
    show();
    await block("Where to send requests");
    expect(screen.queryByRole("heading", { name: "Requests through the bot" })).toBeNull();
    expect(screen.queryByText(/No join requests/)).toBeNull();
  });

  it("keeps the money when requests and channels fail to load", async () => {
    vi.mocked(getDashboardComparison).mockRejectedValue(new Error("offline"));
    show();
    expect(await screen.findByText("Could not load requests and channels")).toBeVisible();
    expect(await screen.findByRole("region", { name: "Revenue minus expenses" })).toHaveTextContent("−600 $");
  });

  it("marks only the estimated figures of a channel and shows the replacement cost in its currency", async () => {
    const data = comparison(0.2, 0.1, [channel(1, -10), channel(2, -20)]);
    data.postcardTheory = { selected: { channels: [{ id: "c1", startSubscribers: 1000 }] } } as unknown as DashboardComparison["postcardTheory"];
    for (const item of data.periods[0].channels) item.metrics.breakEvenInvestment = 50;
    vi.mocked(getDashboardComparison).mockResolvedValue(data);
    show();
    const [measured, estimated] = within(await block("Where to send requests")).getAllByRole("listitem");
    expect(measured).toHaveTextContent("Unsubscribes1%Replacement cost per 1,00050 $");
    expect(measured).not.toHaveTextContent("≈");
    expect(estimated).toHaveTextContent(/≈ \d+Views—.*Unsubscribes≈ 2%Replacement cost per 1,000≈ 50 \$≈ Estimated from incomplete history/);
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
    expect(first).toHaveTextContent(/best.*Views—Payback—Unsubscribes≈ 1%Replacement cost per 1,000—/);
    expect(first.querySelector("details")).not.toHaveAttribute("open");
    fireEvent.click(ranking.getByRole("button", { name: "All channels: 5" }));
    expect(names()).toHaveLength(5);
    expect(ranking.getAllByRole("listitem")[4]).toHaveTextContent("worst");
  });
});

it("declines the Russian word for requests", () => {
  expect([1, 2, 5, 2682].map((n) => requestsText(n, true).replace(/\s/g, " "))).toEqual(["1 заявка", "2 заявки", "5 заявок", "2 682 заявки"]);
});
