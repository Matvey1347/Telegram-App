import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiConfiguration } from "@telegram-system/shared";
import { aiKeys } from "@/lib/features/operations/ai-query-keys";
import { authKeys } from "@/lib/query-keys";
import { aiCost, aiDisplayMoney, aiMoney, aiPermissions } from "./ai-format";
import { AiMonthlyLimit } from "./ai-monthly-limit";
import { AiPeriodFilter, currentAiMonth } from "./ai-period-filter";
import { AiUsagePage } from "./ai-usage-page";
import { CrmAiUsage } from "./crm-ai-usage";

const mocks = vi.hoisted(() => ({
  configuration: vi.fn(),
  updateWorkspace: vi.fn(),
  usage: vi.fn(),
  me: vi.fn(),
  locale: null as null | { locale: "en" | "ru" },
}));
vi.mock("@/lib/features/operations/ai-api", () => ({ aiApi: { ...mocks } }));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/lib/api", () => ({ authApi: { me: mocks.me } }));
vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ t: (key: string) => key }),
  useOptionalI18n: () => mocks.locale,
}));

const config: AiConfiguration = {
  workspaceId: "one",
  canConfigure: true,
  providerConfigured: true,
  deploymentEnabled: true,
  currency: "USD",
  settings: {
    enabled: true,
    automaticEnabled: true,
    dailyBudget: "5.000000000000",
    monthlyBudget: "100.000000000000",
    maxRequestCost: "0.050000000000",
    warningPercent: 80,
  },
  categories: [],
  models: [],
};
const totals = (knownCost: string, unpricedRequests = 0) => ({
  knownCost, unpricedRequests, unknownUsageRequests: 0, requests: 12, totalTokens: "10000",
});
const dashboard = (exhausted = false) => ({
  from: "2026-12-01",
  to: "2026-12-22",
  summary: {
    today: totals("0.004"),
    sevenDays: totals("7.100000000000"),
    month: totals("23.760000000000", 2),
    thirtyDays: totals("30"),
    selected: totals("23.76"),
  },
  byProduct: [],
  budgets: [
    { scope: "WORKSPACE", period: "DAY", exhausted: true },
    { scope: "WORKSPACE", period: "MONTH", exhausted },
  ],
});
function wrap(node: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
  return client;
}
const access = (permissionKeys: string[], isOwner = false) =>
  mocks.me.mockResolvedValue({ workspace: { id: "one", access: { isOwner, permissionKeys } } });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.locale = null;
  mocks.configuration.mockResolvedValue(config);
  mocks.usage.mockResolvedValue(dashboard());
  access([], true);
});
afterEach(() => vi.useRealTimers());

describe("AI spending page", () => {
  // On the 1st the default month period equals "Today" and Apply asks for nothing new.
  beforeEach(() => void vi.setSystemTime(new Date("2026-12-22T12:00:00Z")));

  it("keeps the classic period form in place, with its focus, after the first Apply", async () => {
    wrap(<AiUsagePage />);
    fireEvent.click(await screen.findByRole("button", { name: /filters/i }));
    const apply = screen.getByRole("button", { name: "Apply" });
    apply.focus();
    fireEvent.click(apply);

    expect(screen.getByRole("button", { name: "Apply" })).toBe(apply);
    expect(apply).toHaveFocus();
  });

  it("loads the current UTC month by default and shows three totals without other blocks", async () => {
    wrap(<AiUsagePage />);
    expect(await screen.findByText("$23.76")).toBeVisible();
    expect(mocks.usage).toHaveBeenCalledWith({ ...currentAiMonth(), workspaceId: "one" });
    expect(currentAiMonth(new Date("2026-12-22T23:30:00Z"))).toEqual({ from: "2026-12-01", to: "2026-12-22" });
    expect(screen.getByText("<$0.01")).toBeVisible();
    expect(screen.getByText("$7.1")).toBeVisible();
    expect(screen.getByText(/2 unpriced/)).toBeVisible();
    for (const gone of ["30 days", "Selected period", "Budget balances", "Monthly budget trend", "Requests"])
      expect(screen.queryByText(gone)).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("opens the filter panel from the button and loads the period only after Apply", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
    wrap(<AiUsagePage />);
    await screen.findByText("$23.76");
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "common.filters" }));
    fireEvent.click(screen.getByRole("button", { name: /\d{2}\.\d{2}\.\d{4}/ }));
    fireEvent.click(screen.getByRole("button", { name: /^(Today|Сегодня)$/ }));
    expect(mocks.usage).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(mocks.usage).toHaveBeenCalledTimes(2));
    const { from, to } = mocks.usage.mock.calls[1][0];
    expect(from).toBe(to);
  });

  it("returns to the current month in another workspace", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
    const client = wrap(<AiUsagePage />);
    await screen.findByText("$23.76");
    fireEvent.click(screen.getByRole("button", { name: "common.filters" }));
    fireEvent.click(screen.getByRole("button", { name: /\d{2}\.\d{2}\.\d{4}/ }));
    fireEvent.click(screen.getByRole("button", { name: /^(Today|Сегодня)$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(mocks.usage).toHaveBeenCalledTimes(2));
    act(() => client.setQueryData(authKeys.me(), {
      workspace: { id: "two", access: { isOwner: true, permissionKeys: [] } },
    }));
    await waitFor(() =>
      expect(mocks.usage).toHaveBeenLastCalledWith({ ...currentAiMonth(), workspaceId: "two" }),
    );
  });

  it("does not offer a period older than the kept history", () => {
    const apply = vi.fn();
    wrap(<AiPeriodFilter value={{ from: "2020-01-01", to: "2020-01-31" }} onApply={apply} />);
    expect(screen.getByRole("alert")).toHaveTextContent("History is kept for 90 days.");
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
  });

  it("does not fetch protected data without workspace AI permissions", async () => {
    access([]);
    wrap(<AiUsagePage />);
    await screen.findByRole("alert");
    expect(mocks.usage).not.toHaveBeenCalled();
    expect(mocks.configuration).not.toHaveBeenCalled();
  });

  it("gives a manage-only administrator the limit without loading usage", async () => {
    access(["operations.manageAi"]);
    wrap(<AiUsagePage />);
    expect(await screen.findByRole("textbox", { name: "Monthly limit" })).toHaveValue("100");
    expect(screen.queryByRole("button", { name: "common.filters" })).toBeNull();
    expect(mocks.usage).not.toHaveBeenCalled();
  });

  it("keeps the limit reachable and hides the private error when usage fails", async () => {
    mocks.usage.mockRejectedValue(new Error("secret-provider-body"));
    wrap(<AiUsagePage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Usage could not be loaded.");
    expect(await screen.findByRole("textbox", { name: "Monthly limit" })).toBeVisible();
    expect(screen.queryByText(/secret-provider-body/)).toBeNull();
  });

  it("says generation is stopped only when the monthly limit is reached", async () => {
    wrap(<AiUsagePage />);
    await screen.findByText("$23.76");
    await screen.findByRole("textbox", { name: "Monthly limit" });
    expect(screen.queryByText(/The limit is reached/)).toBeNull();
    mocks.usage.mockResolvedValue(dashboard(true));
    wrap(<AiUsagePage />);
    expect(await screen.findByText(/The limit is reached: new generation is stopped/)).toBeVisible();
  });
});

describe("AI monthly limit", () => {
  it("uses the shared bordered field without a second card in the v2 dialog", async () => {
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}><AiMonthlyLimit workspaceId="one" inModal /></QueryClientProvider>,
    );
    const input = await screen.findByRole("textbox", { name: "Monthly limit" });
    expect(input.closest(".nx-box")).not.toBeNull();
    expect(container.querySelector("div.rounded-lg.border")).toBeNull();
  });

  it("saves only the monthly limit and reuses the returned configuration", async () => {
    const saved = { ...config, settings: { ...config.settings, monthlyBudget: "120.500000000000" } };
    mocks.updateWorkspace.mockResolvedValue(saved);
    const client = wrap(<AiMonthlyLimit workspaceId="one" />);
    const input = await screen.findByRole("textbox", { name: "Monthly limit" });
    expect(input).toHaveValue("100");
    expect(input.nextElementSibling).toHaveTextContent("$");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.change(input, { target: { value: "120,50" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved.");
    expect(mocks.updateWorkspace).toHaveBeenCalledWith("one", { monthlyBudget: "120.50" });
    expect(input).toHaveValue("120.5");
    expect(client.getQueryData(aiKeys.configuration("one"))).toEqual(saved);
    expect(mocks.configuration).toHaveBeenCalledTimes(1);
  });

  it.each(["1e5", "-1", "10000000", "", "abc"])("does not save %j", async (value) => {
    wrap(<AiMonthlyLimit workspaceId="one" />);
    fireEvent.change(await screen.findByRole("textbox"), { target: { value } });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("turns AI on together with the limit when it was off", async () => {
    mocks.configuration.mockResolvedValue({
      ...config, settings: { ...config.settings, enabled: false, monthlyBudget: null },
    });
    mocks.updateWorkspace.mockResolvedValue(config);
    wrap(<AiMonthlyLimit workspaceId="one" />);
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "10" } });
    expect(screen.getByText(/AI is off/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(mocks.updateWorkspace).toHaveBeenCalledWith("one", { monthlyBudget: "10", enabled: true }),
    );
  });

  it("is read-only for viewers", async () => {
    mocks.configuration.mockResolvedValue({ ...config, canConfigure: false });
    wrap(<AiMonthlyLimit workspaceId="one" />);
    expect(await screen.findByText("$100")).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("AI formatting and access", () => {
  it("shows dollars without trailing zeros and rounds page totals to cents", () => {
    expect(aiMoney("100.000000000000")).toBe("$100");
    expect(aiMoney("0.000000000001")).toBe("$0.000000000001");
    expect(aiMoney(null)).toBe("Unknown");
    expect(["0", "12.500000000000", "1.995", "0.0049", "0.996"].map(aiDisplayMoney)).toEqual([
      "$0", "$12.5", "$2", "<$0.01", "$1",
    ]);
    expect(aiCost({ knownCost: "0", unpricedRequests: 1, unknownUsageRequests: 0 })).toBe("$0 + unknown");
    expect(aiCost({ knownCost: "10.21", unpricedRequests: 1, unknownUsageRequests: 0 }, "неизвестно")).toBe("$10.21 + неизвестно");
  });

  it("isolates workspaces and keeps view and manage separate", () => {
    expect(aiKeys.usage("one", {})).not.toEqual(aiKeys.usage("two", {}));
    expect(aiPermissions()).toEqual({ view: false, manage: false });
    expect(aiPermissions({ isOwner: false, permissionKeys: ["operations.viewAiUsage"] })).toEqual({ view: true, manage: false });
    expect(aiPermissions({ isOwner: true, permissionKeys: [] })).toEqual({ view: true, manage: true });
  });

  it("shows monthly CRM costs, tokens and requests immediately", async () => {
    mocks.locale = { locale: "ru" };
    mocks.usage.mockResolvedValue({ summary: { selected: totals("10.21", 1) }, pendingRequests: 2, byFeature: [] });
    wrap(<CrmAiUsage />);
    await screen.findByText("$10.21 + неизвестно");
    expect(screen.getByLabelText("Расходы AI")).toBeTruthy();
    expect(screen.getByText("10 000 токенов")).toBeTruthy();
    expect(screen.getByText("12 запросов")).toBeTruthy();
    expect(screen.getByTitle("Расходы за текущий месяц")).toBeTruthy();
    expect(screen.getByText("2 в обработке")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Статистика →" })).toHaveAttribute("href", "/ai/usage");
  });

  it("localizes English CRM usage, including loading, pending, accessibility and unknown cost", async () => {
    mocks.locale = { locale: "en" };
    mocks.usage.mockResolvedValue({ summary: { selected: totals("4.25", 1) }, pendingRequests: 2, byFeature: [] });
    const client = wrap(<CrmAiUsage />);
    await screen.findByText("$4.25 + unknown");
    expect(screen.getByLabelText("AI Usage")).toBeTruthy();
    expect(screen.getByText("10 000 tokens")).toBeTruthy();
    expect(screen.getByText("12 requests")).toBeTruthy();
    expect(screen.getByTitle("Current month spend")).toBeTruthy();
    expect(screen.getByText("2 pending")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Statistics →" })).toBeTruthy();
    client.clear();

    mocks.usage.mockImplementation(() => new Promise(() => {}));
    wrap(<CrmAiUsage />);
    expect(await screen.findByRole("status")).toHaveTextContent("Loading AI spend…");
  });

  it("localizes Russian loading, errors and empty results", async () => {
    mocks.locale = { locale: "ru" };
    mocks.usage.mockImplementation(() => new Promise(() => {}));
    wrap(<CrmAiUsage />);
    expect(await screen.findByRole("status")).toHaveTextContent("Загрузка расходов…");
  });

  it("localizes Russian errors", async () => {
    mocks.locale = { locale: "ru" };
    mocks.usage.mockRejectedValueOnce(new Error("offline"));
    wrap(<CrmAiUsage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Расходы недоступны Повторить");
  });

  it("localizes English errors", async () => {
    mocks.locale = { locale: "en" };
    mocks.usage.mockRejectedValueOnce(new Error("offline"));
    wrap(<CrmAiUsage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("AI spend unavailable Retry");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("shows the empty CRM usage state in Russian", async () => {
    mocks.locale = { locale: "ru" };
    access([], true);
    mocks.usage.mockResolvedValueOnce({ summary: {}, pendingRequests: 0, byFeature: [] });
    wrap(<CrmAiUsage />);
    expect(await screen.findByText("Нет данных о расходах")).toBeTruthy();
  });

  it("shows the empty CRM usage state in English", async () => {
    mocks.locale = { locale: "en" };
    mocks.usage.mockResolvedValueOnce({ summary: {}, pendingRequests: 0, byFeature: [] });
    wrap(<CrmAiUsage />);
    expect(await screen.findByText("No AI spend data")).toBeTruthy();
  });
});
