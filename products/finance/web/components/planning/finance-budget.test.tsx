import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FinanceFeedbackProvider } from "@consumer-finance/web/components/ui/finance-feedback";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ConsumerFinanceDashboard } from "@telegram-system/shared";
import { FinanceBudget } from "@consumer-finance/web/components/planning/finance-budget";

const api = vi.hoisted(() => ({
  dashboard: vi.fn(),
  categories: vi.fn(),
  limits: vi.fn(),
  smartLimits: vi.fn(),
  saveLimit: vi.fn(),
}));

vi.mock("@consumer-finance/web/lib/api/consumer-finance-insights-api", () => ({
  consumerFinanceInsightsApi: { dashboard: api.dashboard },
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-ledger-api", () => ({
  consumerFinanceLedgerApi: { categories: api.categories },
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-planning-api", () => ({
  consumerFinancePlanningApi: {
    limits: api.limits,
    smartLimits: api.smartLimits,
    saveLimit: api.saveLimit,
  },
}));

const dashboard: ConsumerFinanceDashboard = {
  profile: {
    id: "profile",
    defaultCurrency: "USD",
    timezone: "UTC",
    locale: "en",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    telegramUser: { displayName: "Ada", username: null, avatarUrl: null },
  },
  stats: {
    currency: "USD",
    income: "0",
    expense: "0",
    saved: "0",
    invested: "0",
    investmentReturns: "0",
    net: "0",
    netWorth: {
      amount: "0",
      currency: "USD",
      cashAmount: "0",
      investmentValue: "0",
      complete: true,
      excludedAccountCount: 0,
      excludedInvestmentCount: 0,
    },
    totalBalance: {
      amount: "0",
      currency: "USD",
      includedAccountCount: 0,
      excludedAccounts: [],
    },
    accounts: [],
    categories: [],
  },
  limits: [],
  savings: {
    currency: "USD",
    allocated: "0",
    backed: "0",
    activeGoals: 0,
    completedGoals: 0,
    underfundedGoals: 0,
    excludedGoals: [],
  },
  investments: {
    currency: "USD",
    totalInvested: "0",
    totalReturned: "0",
    currentValue: "0",
    profitLoss: "0",
    returnPercentage: null,
    activeInvestments: 0,
    closedInvestments: 0,
    excludedInvestments: [],
  },
  recent: [],
};

describe("FinanceBudget request graph", () => {
  it("starts dashboard, categories and smart limits together without a duplicate limits GET", async () => {
    let resolveDashboard!: (value: ConsumerFinanceDashboard) => void;
    let resolveCategories!: (value: []) => void;
    let resolveSmartLimits!: (value: []) => void;
    api.dashboard.mockReturnValue(
      new Promise((resolve) => {
        resolveDashboard = resolve;
      }),
    );
    api.categories.mockReturnValue(
      new Promise((resolve) => {
        resolveCategories = resolve;
      }),
    );
    api.smartLimits.mockReturnValue(
      new Promise((resolve) => {
        resolveSmartLimits = resolve;
      }),
    );

    render(
      <FinanceFeedbackProvider><QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <FinanceBudget botId="bot" locale="en" onUpgrade={vi.fn()} />
      </QueryClientProvider></FinanceFeedbackProvider>,
    );

    await waitFor(() => {
      expect(api.dashboard).toHaveBeenCalledOnce();
      expect(api.categories).toHaveBeenCalledOnce();
      expect(api.smartLimits).toHaveBeenCalledOnce();
    });
    expect(api.limits).not.toHaveBeenCalled();
    resolveDashboard(dashboard);
    resolveCategories([]);
    resolveSmartLimits([]);
    expect(await screen.findByText("Smart limits")).toBeInTheDocument();
  });
});

it("validates the monthly amount before saving a budget", async () => {
  api.dashboard.mockResolvedValue(dashboard);
  api.categories.mockResolvedValue([
    {
      id: "food",
      name: "Food",
      type: "EXPENSE",
      iconPresentation: { type: "unicode", value: "🍲" },
    },
  ]);
  api.smartLimits.mockResolvedValue([]);
  api.saveLimit.mockRejectedValue(new Error("test response"));
  render(
    <FinanceFeedbackProvider><QueryClientProvider client={new QueryClient()}>
      <FinanceBudget botId="bot" locale="en" onUpgrade={vi.fn()} />
    </QueryClientProvider></FinanceFeedbackProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Add budget" }));
  fireEvent.click(screen.getByRole("button", { name: "Select a category" }));
  fireEvent.click(await screen.findByRole("option", { name: /Food/ }));
  const dialog = screen.getByRole("dialog");
  const amount = within(dialog).getByRole("textbox");
  const save = within(dialog).getByRole("button", { name: "Save budget" });
  for (const value of ["12.", "1e3"]) {
    fireEvent.change(amount, { target: { value } });
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(api.saveLimit).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/enter a positive amount/i)).toBeVisible();
  }
  fireEvent.change(amount, { target: { value: "12,5" } });
  fireEvent.click(save);
  await waitFor(() =>
    expect(api.saveLimit).toHaveBeenCalledWith(
      "bot",
      expect.objectContaining({ amount: "12.5", categoryId: "food" }),
    ),
  );
});

describe("budget modal save feedback", () => {
  async function openFilled() {
    api.dashboard.mockResolvedValue(dashboard);
    api.categories.mockResolvedValue([
      { id: "food", name: "Food", type: "EXPENSE", iconPresentation: { type: "unicode", value: "🍲" } },
    ]);
    api.smartLimits.mockResolvedValue([]);
    render(
      <FinanceFeedbackProvider>
        <QueryClientProvider client={new QueryClient()}>
          <FinanceBudget botId="bot" locale="en" onUpgrade={vi.fn()} />
        </QueryClientProvider>
      </FinanceFeedbackProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Add budget" }));
    fireEvent.click(screen.getByRole("button", { name: "Select a category" }));
    fireEvent.click(await screen.findByRole("option", { name: /Food/ }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "50" } });
    return dialog;
  }

  it("shows the loader with a disabled footer, then closes with a saved alert", async () => {
    let resolve!: (v: unknown) => void;
    api.saveLimit.mockReturnValue(new Promise((r) => (resolve = r)));
    const dialog = await openFilled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save budget" }));
    expect(await screen.findByRole("status")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Save budget" })).toBeDisabled();
    expect(screen.queryByText(/processing/i)).not.toBeInTheDocument();
    resolve({ id: "l", categoryId: "food", amount: "50", currency: "USD" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByText("Saved.")).toBeInTheDocument();
  });

  it("keeps the window and the entered amount on error with one alert", async () => {
    api.saveLimit.mockRejectedValue(new Error("boom"));
    const dialog = await openFilled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save budget" }));
    expect(await screen.findAllByText("Could not save the budget.")).toHaveLength(1);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(within(dialog).getByRole("textbox")).toHaveValue("50");
    expect(screen.queryByRole("status", { name: "Loading" })).not.toBeInTheDocument();
  });
});
