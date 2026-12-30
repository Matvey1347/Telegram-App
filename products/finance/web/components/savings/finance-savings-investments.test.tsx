import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FinanceFeedbackProvider } from "@consumer-finance/web/components/ui/finance-feedback";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FinanceSavings } from "@consumer-finance/web/components/savings/finance-savings";
import { FinanceInvestmentCreateModal } from "@consumer-finance/web/components/investments/finance-investment-create-modal";
import { FinanceInvestments } from "@consumer-finance/web/components/investments/finance-investments";

const api = vi.hoisted(() => ({
  savings: vi.fn(),
  investments: vi.fn(),
  createInvestment: vi.fn(),
  updateInvestment: vi.fn(),
  archiveInvestment: vi.fn(),
  summary: vi.fn(),
  accounts: vi.fn(),
  addCashFlow: vi.fn(),
  allocate: vi.fn(),
  createGoal: vi.fn(),
  updateGoal: vi.fn(),
  completeGoal: vi.fn(),
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-savings-goals-api", () => ({
  consumerFinanceSavingsGoalsApi: {
    list: api.savings,
    allocate: api.allocate,
    create: api.createGoal,
    update: api.updateGoal,
    complete: api.completeGoal,
  },
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-investments-api", () => ({
  consumerFinanceInvestmentsApi: {
    list: api.investments,
    create: api.createInvestment,
    update: api.updateInvestment,
    archive: api.archiveInvestment,
    summary: api.summary,
    addCashFlow: api.addCashFlow,
  },
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-ledger-api", () => ({
  consumerFinanceLedgerApi: { accounts: api.accounts },
}));

function host(node: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <FinanceFeedbackProvider>{node}</FinanceFeedbackProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.savings.mockReset().mockResolvedValue({ items: [], nextCursor: null });
  api.accounts.mockReset().mockResolvedValue([]);
  api.investments
    .mockReset()
    .mockResolvedValue({ items: [], nextCursor: null });
  api.summary.mockReset().mockResolvedValue({
    currency: "USD",
    totalInvested: "0",
    totalReturned: "0",
    currentValue: "0",
    profitLoss: "0",
    returnPercentage: null,
    activeInvestments: 0,
    closedInvestments: 0,
    excludedInvestments: [],
  });
  api.allocate.mockReset();
  api.createGoal.mockReset();
  api.updateGoal.mockReset();
  api.completeGoal.mockReset();
  api.addCashFlow.mockReset();
  api.createInvestment.mockReset();
  api.updateInvestment.mockReset();
  api.archiveInvestment.mockReset();
});

describe("Consumer Finance savings and investments screens", () => {
  it("explains import conflicts while preserving an edited goal draft", async () => {
    const goal = { id: "goal-1", name: "Home", targetAmount: "100", currency: "USD", status: "ACTIVE", currentAllocated: "0", linkedAllocated: "0", legacyUnlinkedAmount: "0", backedAmount: "0", remainingAmount: "100", progressPercentage: 0, fundingStatus: "BACKED", createdAt: "2026-01-01", updatedAt: "2026-01-01" };
    api.savings.mockResolvedValue({ items: [goal], nextCursor: null });
    api.updateGoal.mockRejectedValue({ isAxiosError: true, response: { status: 409, data: { code: "FINANCE_IMPORT_IN_PROGRESS" } } });
    host(<FinanceSavings botId="bot" locale="en" defaultCurrency="USD" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit goal" }));
    const dialog = screen.getByRole("dialog");
    const name = within(dialog).getAllByRole("textbox")[0]!;
    fireEvent.change(name, { target: { value: "New home" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Update goal" }));
    expect(await screen.findByText("Import is in progress. Please try again in a minute.")).toBeVisible();
    expect(name).toHaveValue("New home");
  });

  it("explains an import conflict when completing a goal", async () => {
    const goal = { id: "goal-1", name: "Home", targetAmount: "100", currency: "USD", status: "ACTIVE", currentAllocated: "0", linkedAllocated: "0", legacyUnlinkedAmount: "0", backedAmount: "0", remainingAmount: "100", progressPercentage: 0, fundingStatus: "BACKED", createdAt: "2026-01-01", updatedAt: "2026-01-01" };
    api.savings.mockResolvedValue({ items: [goal], nextCursor: null });
    api.completeGoal.mockRejectedValue({ isAxiosError: true, response: { status: 409, data: { code: "FINANCE_IMPORT_IN_PROGRESS" } } });
    host(<FinanceSavings botId="bot" locale="en" defaultCurrency="USD" />);
    fireEvent.click(await screen.findByRole("button", { name: "Complete" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Import is in progress. Please try again in a minute.");
  });
  it("loads subsequent savings pages with the server status filter", async () => {
    api.savings.mockImplementation((_bot: string, query: { cursor?: string }) =>
      Promise.resolve({
        items: [],
        nextCursor: query.cursor ? null : "goal-next",
      }),
    );
    host(<FinanceSavings botId="bot" locale="en" defaultCurrency="USD" />);
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    expect(api.savings).toHaveBeenLastCalledWith("bot", {
      status: "ACTIVE",
      cursor: "goal-next",
      limit: 50,
    });
  });

  it("loads up to 100 active reallocation destinations outside the active filter", async () => {
    host(<FinanceSavings botId="bot" locale="en" defaultCurrency="USD" />);
    fireEvent.click(await screen.findByRole("button", { name: "🟢 Active" }));
    fireEvent.click(screen.getByRole("option", { name: "✅ Completed" }));
    await waitFor(() =>
      expect(api.savings).toHaveBeenCalledWith("bot", {
        status: "ACTIVE",
        cursor: undefined,
        limit: 50,
      }),
    );
  });

  it("renders the savings empty state and opens the account-independent goal editor", async () => {
    host(<FinanceSavings botId="bot" locale="en" defaultCurrency="USD" />);
    expect(await screen.findByText(/No savings goals yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add goal" }));
    expect(
      screen.getByRole("dialog", { name: "Add goal" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/without changing account balances/i),
    ).toBeInTheDocument();
  });

  it("validates the target amount before creating a savings goal", async () => {
    api.createGoal.mockRejectedValue(new Error("test response"));
    host(<FinanceSavings botId="bot" locale="en" defaultCurrency="USD" />);
    fireEvent.click(await screen.findByRole("button", { name: "Add goal" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getAllByRole("textbox")[0]!, {
      target: { value: "Rainy day" },
    });
    const amount = dialog.querySelector('input[inputmode="decimal"]')!;
    const submit = within(dialog).getByRole("button", { name: "Create goal" });
    for (const value of ["12.", "1e3"]) {
      fireEvent.change(amount, { target: { value } });
      expect(submit).toBeDisabled();
      fireEvent.submit(amount.closest("form")!);
      expect(api.createGoal).not.toHaveBeenCalled();
      expect(within(dialog).getByText(/enter a positive amount/i)).toBeVisible();
    }
    fireEvent.change(amount, { target: { value: "12,500001" } });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(api.createGoal).toHaveBeenCalledWith(
        "bot",
        expect.objectContaining({ targetAmount: "12.500001" }),
      ),
    );
  });

  it("reuses the allocation idempotency key when a failed submit is retried", async () => {
    const goal = {
      id: "goal-1",
      name: "Home",
      targetAmount: "100",
      currency: "USD",
      status: "ACTIVE" as const,
      currentAllocated: "25",
      linkedAllocated: "25",
      legacyUnlinkedAmount: "0",
      backedAmount: "25",
      remainingAmount: "75",
      progressPercentage: 25,
      fundingStatus: "BACKED" as const,
      createdAt: "2026-01-01",
      updatedAt: "2026-01-01",
    };
    api.savings.mockResolvedValue({ items: [goal], nextCursor: null });
    api.accounts.mockResolvedValue([
      {
        id: "account-1",
        name: "Cash",
        type: "CASH",
        currency: "USD",
        openingBalance: "100",
        balance: "100",
      },
    ]);
    api.allocate
      .mockRejectedValueOnce({ isAxiosError: true, response: { status: 409, data: { code: "FINANCE_IMPORT_IN_PROGRESS" } } })
      .mockResolvedValueOnce({
        goals: [goal],
        movement: null,
        duplicate: true,
      });
    host(<FinanceSavings botId="bot" locale="en" defaultCurrency="USD" />);
    await screen.findByText("Home");
    fireEvent.click(screen.getByRole("button", { name: "Allocate" }));
    const dialog = screen.getByRole("dialog");
    const amount = dialog.querySelector('input[inputmode="decimal"]');
    expect(amount).not.toBeNull();
    const submit = within(dialog).getByRole("button", { name: "Allocate" });
    for (const value of ["12.", "1e3"]) {
      fireEvent.change(amount!, { target: { value } });
      expect(submit).toBeDisabled();
      fireEvent.submit(amount!.closest("form")!);
      expect(api.allocate).not.toHaveBeenCalled();
      expect(within(dialog).getByText(/enter a positive amount/i)).toBeVisible();
    }
    fireEvent.change(amount!, { target: { value: "12,5" } });
    fireEvent.click(submit);
    // The failure is a compact alert outside the dialog; the dialog stays open
    // with the typed data and no loader.
    expect(await screen.findByRole("alert")).toHaveTextContent("Import is in progress. Please try again in a minute.");
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(within(dialog).queryByRole("status")).not.toBeInTheDocument();
    expect(amount).toHaveValue("12,5");
    fireEvent.click(within(dialog).getByRole("button", { name: "Allocate" }));
    await waitFor(() => expect(api.allocate).toHaveBeenCalledTimes(2));

    expect(api.allocate.mock.calls[0][2].amount).toBe("12.5");
    expect(api.allocate.mock.calls[0][2].idempotencyKey).toBe(
      api.allocate.mock.calls[1][2].idempotencyKey,
    );
  });

  it("renders universal investment economics and opens one bounded detail route", async () => {
    const onOpen = vi.fn();
    api.investments.mockResolvedValue({
      items: [
        {
          id: "studio",
          name: "Photo studio",
          type: "BUSINESS",
          currency: "USD",
          status: "ACTIVE",
          startedAt: "2026-01-01",
          totalInvested: "0",
          totalReturned: "5",
          currentValue: "25",
          profitLoss: "30",
          returnPercentage: null,
          createdAt: "2026-01-01",
          updatedAt: "2026-01-01",
        },
      ],
      nextCursor: null,
    });
    host(
      <FinanceInvestments
        botId="bot"
        locale="en"
        defaultCurrency="USD"
        onOpen={onOpen}
      />,
    );
    expect(await screen.findByText("Photo studio")).toBeInTheDocument();
    expect(screen.getByText("Positive result · —")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open details" }));
    expect(onOpen).toHaveBeenCalledWith("studio");
    expect(api.investments).toHaveBeenCalledOnce();
  });

  it("adds a contribution from an active investment card with an account emoji", async () => {
    const investment = {
      id: "studio",
      name: "Photo studio",
      type: "BUSINESS",
      currency: "USD",
      status: "ACTIVE" as const,
      startedAt: "2026-01-01",
      totalInvested: "0",
      totalReturned: "0",
      currentValue: "0",
      profitLoss: "0",
      returnPercentage: null,
      createdAt: "2026-01-01",
      updatedAt: "2026-01-01",
    };
    api.investments.mockResolvedValue({
      items: [investment],
      nextCursor: null,
    });
    api.accounts.mockResolvedValue([
      {
        id: "account-1",
        name: "Cash",
        type: "CASH",
        currency: "USD",
        iconPresentation: { type: "unicode", value: "💵" },
      },
    ]);
    api.addCashFlow.mockResolvedValue({
      investment: { ...investment, totalInvested: "20" },
      account: null,
      cashFlow: null,
      valuation: null,
    });
    host(
      <FinanceInvestments
        botId="bot"
        locale="en"
        defaultCurrency="USD"
        onOpen={vi.fn()}
      />,
    );
    await screen.findByText("Photo studio");
    fireEvent.click(screen.getByRole("button", { name: "Investment actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Contribution" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Contribution: Photo studio",
    });
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: /Cash.*USD/i }),
      ).toBeInTheDocument(),
    );
    expect(within(dialog).getByText("💵")).toBeInTheDocument();
    const amount = dialog.querySelector('input[inputmode="decimal"]');
    expect(amount).not.toBeNull();
    fireEvent.change(amount!, { target: { value: "20" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Contribution" }),
    );
    await waitFor(() => expect(api.addCashFlow).toHaveBeenCalledOnce());
    expect(api.addCashFlow).toHaveBeenCalledWith(
      "bot",
      "studio",
      expect.objectContaining({
        kind: "CONTRIBUTION",
        accountId: "account-1",
        amount: "20",
      }),
    );
  });

  it("archives a closed investment from its card actions", async () => {
    const investment = {
      id: "studio",
      name: "Photo studio",
      type: "BUSINESS",
      currency: "USD",
      status: "CLOSED" as const,
      startedAt: "2026-01-01",
      totalInvested: "20",
      totalReturned: "20",
      currentValue: "0",
      profitLoss: "0",
      returnPercentage: 0,
      createdAt: "2026-01-01",
      updatedAt: "2026-01-01",
    };
    api.investments.mockResolvedValue({
      items: [investment],
      nextCursor: null,
    });
    api.archiveInvestment.mockResolvedValue({
      ...investment,
      status: "ARCHIVED",
    });
    host(
      <FinanceInvestments
        botId="bot"
        locale="en"
        defaultCurrency="USD"
        onOpen={vi.fn()}
      />,
    );
    await screen.findByText("Photo studio");
    fireEvent.click(screen.getByRole("button", { name: "Investment actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(api.archiveInvestment).toHaveBeenCalledWith("bot", "studio"),
    );
  });

  it("loads subsequent investment pages without dropping the status filter", async () => {
    api.investments.mockImplementation(
      (_bot: string, query: { cursor?: string }) =>
        Promise.resolve({
          items: [],
          nextCursor: query.cursor ? null : "asset-next",
        }),
    );
    host(
      <FinanceInvestments
        botId="bot"
        locale="en"
        defaultCurrency="USD"
        onOpen={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    expect(api.investments).toHaveBeenLastCalledWith("bot", {
      status: "ACTIVE",
      sortBy: "UPDATED",
      sortDirection: "DESC",
      cursor: "asset-next",
      limit: 50,
    });
  });

  it("sends investment field and direction sorting and starts a fresh cursor chain", async () => {
    api.investments.mockImplementation(
      (_bot: string, query: { cursor?: string }) =>
        Promise.resolve({
          items: [],
          nextCursor: query.cursor ? null : "asset-next",
        }),
    );
    host(
      <FinanceInvestments
        botId="bot"
        locale="en"
        defaultCurrency="USD"
        onOpen={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    await waitFor(() => expect(api.investments).toHaveBeenCalledTimes(2));
    fireEvent.click(
      screen.getByRole("button", { name: "Sort investments by" }),
    );
    fireEvent.click(screen.getByRole("option", { name: "Invested amount" }));
    await waitFor(() =>
      expect(api.investments).toHaveBeenLastCalledWith("bot", {
        status: "ACTIVE",
        sortBy: "INVESTED",
        sortDirection: "DESC",
        cursor: undefined,
        limit: 50,
      }),
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: /Sort investments by: Descending.*Ascending/i,
      }),
    );
    await waitFor(() =>
      expect(api.investments).toHaveBeenLastCalledWith("bot", {
        status: "ACTIVE",
        sortBy: "INVESTED",
        sortDirection: "ASC",
        cursor: undefined,
        limit: 50,
      }),
    );
  });

  it("opens a new investment directly and saves a named emoji custom type", async () => {
    api.createInvestment.mockResolvedValue({ id: "studio" });
    host(
      <FinanceInvestments
        botId="bot"
        locale="en"
        defaultCurrency="USD"
        onOpen={vi.fn()}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Add investment" }),
    );
    const editor = await screen.findByRole("dialog", {
      name: "Add investment",
    });
    expect(within(editor).queryByText("What do you want to add?")).toBeNull();
    fireEvent.change(within(editor).getAllByRole("textbox")[0], {
      target: { value: "My collection" },
    });
    fireEvent.click(within(editor).getByRole("button", { name: "Other" }));
    fireEvent.click(await screen.findByRole("option", { name: "Custom type" }));
    fireEvent.change(within(editor).getAllByRole("textbox")[1], {
      target: { value: "Collectibles" },
    });
    fireEvent.change(within(editor).getAllByRole("textbox")[2], {
      target: { value: "🧸" },
    });
    fireEvent.click(
      within(editor).getByRole("button", { name: "Create investment" }),
    );

    await waitFor(() =>
      expect(api.createInvestment).toHaveBeenCalledWith(
        "bot",
        expect.objectContaining({
          name: "My collection",
          type: "OTHER",
          customTypeName: "Collectibles",
          customTypeEmoji: "🧸",
        }),
      ),
    );
  });
});

describe("investment modal save UX", () => {
  const studio = {
    id: "studio", name: "Photo studio", type: "BUSINESS", currency: "USD",
    status: "ACTIVE" as const, startedAt: "2026-01-01", totalInvested: "0",
    totalReturned: "0", currentValue: "0", profitLoss: "0",
    returnPercentage: null, createdAt: "2026-01-01", updatedAt: "2026-01-01",
  };
  const openContribution = async () => {
    api.investments.mockResolvedValue({ items: [studio], nextCursor: null });
    host(
      <FinanceInvestments botId="bot" locale="en" defaultCurrency="USD" onOpen={vi.fn()} />,
    );
    await screen.findByText("Photo studio");
    fireEvent.click(screen.getByRole("button", { name: "Investment actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Contribution" }));
    return screen.findByRole("dialog", { name: "Contribution: Photo studio" });
  };

  it("tells the user once when accounts fail to load for a contribution", async () => {
    api.accounts.mockRejectedValue(new Error("down"));
    const dialog = await openContribution();
    expect(await screen.findByText("Accounts could not be loaded.")).toBeInTheDocument();
    expect(screen.getAllByText("Accounts could not be loaded.")).toHaveLength(1);
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Contribution" })).toBeDisabled();
  });

  it("keeps the contribution window and amount after a failed submit, with one alert", async () => {
    api.accounts.mockResolvedValue([
      { id: "account-1", name: "Cash", type: "CASH", currency: "USD",
        iconPresentation: { type: "unicode", value: "💵" } },
    ]);
    api.addCashFlow.mockRejectedValue(new Error("boom"));
    const dialog = await openContribution();
    await waitFor(() => expect(within(dialog).getByRole("button", { name: /Cash.*USD/i })).toBeInTheDocument());
    const amount = dialog.querySelector('input[inputmode="decimal"]')!;
    fireEvent.change(amount, { target: { value: "20" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Contribution" }));
    expect(await screen.findByText("The investment action could not be completed.")).toBeInTheDocument();
    expect(screen.getAllByText("The investment action could not be completed.")).toHaveLength(1);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(amount).toHaveValue("20");
    expect(dialog.querySelector("[data-modal-loader]")).toBeNull();
  });

  describe("editor", () => {
    const fill = async (onClose = vi.fn()) => {
      host(
        <FinanceInvestmentCreateModal botId="bot" locale="en" defaultCurrency="USD" onClose={onClose} />,
      );
      const dialog = await screen.findByRole("dialog");
      const name = dialog.querySelector("input")!;
      fireEvent.change(name, { target: { value: "Flat" } });
      return { dialog, name, onClose };
    };

    it("keeps the window and data after an error, with one alert and no loader", async () => {
      api.createInvestment.mockRejectedValue(new Error("boom"));
      const { dialog, name, onClose } = await fill();
      fireEvent.click(within(dialog).getByRole("button", { name: "Create investment" }));
      expect(await screen.findByText("The investment could not be saved.")).toBeInTheDocument();
      expect(screen.getAllByText("The investment could not be saved.")).toHaveLength(1);
      expect(onClose).not.toHaveBeenCalled();
      expect(name).toHaveValue("Flat");
      expect(dialog.querySelector("[data-modal-loader]")).toBeNull();
    });

    it("shows the loader with a disabled footer while saving, then closes with a success alert", async () => {
      let resolve!: (value: unknown) => void;
      api.createInvestment.mockReturnValue(new Promise((r) => { resolve = r; }));
      const { dialog, onClose } = await fill();
      fireEvent.click(within(dialog).getByRole("button", { name: "Create investment" }));
      await waitFor(() => expect(dialog.querySelector("[data-modal-loader]")).not.toBeNull());
      expect(dialog.querySelector("footer fieldset")).toBeDisabled();
      expect(screen.queryByText(/Processing/)).toBeNull();
      resolve({});
      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(await screen.findByText("Saved.")).toBeInTheDocument();
    });
  });
});
