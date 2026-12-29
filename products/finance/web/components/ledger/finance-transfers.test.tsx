import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render as baseRender, screen, waitFor } from "@testing-library/react";
import type {
  ConsumerFinanceAccount,
  ConsumerFinanceDashboard,
  ConsumerFinanceTransfer,
} from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { consumerFinanceKeys } from "@consumer-finance/web/lib/query/consumer-finance-query-keys";
import { FinanceTransfers } from "@consumer-finance/web/components/ledger/finance-transfers";
import { FinanceFeedbackProvider } from "@consumer-finance/web/components/ui/finance-feedback";

const render = (ui: React.ReactElement, options?: Parameters<typeof baseRender>[1]) =>
  baseRender(ui, { wrapper: FinanceFeedbackProvider, ...options });

const api = vi.hoisted(() => ({
  accounts: vi.fn(),
  transfers: vi.fn(),
  deleteTransfer: vi.fn(),
}));

vi.mock("@consumer-finance/web/lib/api/consumer-finance-ledger-api", () => ({
  consumerFinanceLedgerApi: { accounts: api.accounts },
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-api", () => ({
  consumerFinanceApi: {
    transfers: api.transfers,
    createTransfer: vi.fn(),
    updateTransfer: vi.fn(),
    deleteTransfer: api.deleteTransfer,
  },
}));

const account = (
  id: string,
  archivedAt: string | null = null,
): ConsumerFinanceAccount => ({
  id,
  name: `Account ${id}`,
  iconPresentation: { type: "unicode", value: "💳" },
  type: "CARD",
  currency: "USD",
  openingBalance: "0",
  balance: "100",
  defaultCurrency: "USD",
  archivedAt,
});

function renderTransfers(
  onCreateAccount = vi.fn(),
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  }),
) {
  render(
    <QueryClientProvider client={client}>
      <FinanceTransfers
        botId="bot"
        locale="en"
        timezone="UTC"
        onCreateAccount={onCreateAccount}
      />
    </QueryClientProvider>,
  );
  return onCreateAccount;
}

describe("FinanceTransfers account prerequisite", () => {
  beforeEach(() => {
    api.accounts.mockReset();
    api.transfers.mockReset();
    api.deleteTransfer.mockReset();
    api.transfers.mockResolvedValue({ items: [], nextCursor: null });
  });

  it("explains a temporary import conflict when deleting a transfer", async () => {
    api.accounts.mockResolvedValue([account("one"), account("two")]);
    api.transfers.mockResolvedValue({ items: [{
      id: "transfer", fromAccountId: "one", toAccountId: "two", fromAmount: "5", toAmount: "5",
      fromCurrency: "USD", toCurrency: "USD", exchangeRate: "1", occurredAt: "2026-09-19T12:00:00Z",
      fromAccount: account("one"), toAccount: account("two"),
    }], nextCursor: null });
    api.deleteTransfer.mockRejectedValue({ isAxiosError: true, response: { status: 409, data: { code: "FINANCE_IMPORT_IN_PROGRESS" } } });
    renderTransfers();
    fireEvent.click(await screen.findByRole("button", { name: "Delete transfer" }));
    expect(await screen.findByText("Import is in progress. Please try again in a minute.")).toBeInTheDocument();
    expect(screen.queryByText("Could not complete this action. Try again.")).not.toBeInTheDocument();
  });

  it("offers the first account as the only action when no active account exists", async () => {
    api.accounts.mockResolvedValue([]);
    renderTransfers();

    expect(
      await screen.findByRole("button", { name: "Create first account" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(api.transfers).not.toHaveBeenCalled();
  });

  it("shows only the second-account action and skips history with one active account", async () => {
    api.accounts.mockResolvedValue([account("one")]);
    const onCreateAccount = renderTransfers();

    expect(
      await screen.findByText(
        "A transfer cannot be made while you have only one active account.",
      ),
    ).toBeInTheDocument();
    const create = screen.getByRole("button", {
      name: "Create second account",
    });
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(
      screen.queryByPlaceholderText("Search description"),
    ).not.toBeInTheDocument();
    expect(api.transfers).not.toHaveBeenCalled();

    fireEvent.click(create);
    expect(onCreateAccount).toHaveBeenCalledOnce();
  });

  it("shows the second-account state immediately from the dashboard cache", () => {
    api.accounts.mockReturnValue(new Promise(() => undefined));
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
    });
    client.setQueryData(consumerFinanceKeys.dashboard("bot"), {
      stats: { accounts: [account("one")] },
    } as ConsumerFinanceDashboard);

    renderTransfers(vi.fn(), client);

    expect(
      screen.getByRole("button", { name: "Create second account" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(api.accounts).not.toHaveBeenCalled();
    expect(api.transfers).not.toHaveBeenCalled();
  });

  it("does not count an archived account toward the transfer prerequisite", async () => {
    api.accounts.mockResolvedValue([
      account("active"),
      account("archived", "2026-09-08T00:00:00.000Z"),
    ]);
    renderTransfers();

    expect(
      await screen.findByRole("button", { name: "Create second account" }),
    ).toBeInTheDocument();
    expect(api.transfers).not.toHaveBeenCalled();
  });

  it("loads transfer tools and history when two active accounts exist", async () => {
    api.accounts.mockResolvedValue([account("one"), account("two")]);
    renderTransfers();

    await waitFor(() => expect(api.transfers).toHaveBeenCalledOnce());
    expect(
      await screen.findByPlaceholderText("Search description"),
    ).toBeInTheDocument();
    expect(screen.getByText("No matching transfers.")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Create second account" }),
    ).not.toBeInTheDocument();
  });

  it("shows only the selected transfer page and navigates back without another request", async () => {
    api.accounts.mockResolvedValue([account("one"), account("two")]);
    const transfer = (id: string): ConsumerFinanceTransfer => ({
      id,
      fromAccountId: "one",
      toAccountId: "two",
      fromAmount: "10",
      toAmount: "10",
      fromCurrency: "USD",
      toCurrency: "USD",
      exchangeRate: "1",
      occurredAt: "2026-09-19T12:00:00Z",
      description: `Transfer ${id}`,
      fromAccount: account("one"),
      toAccount: account("two"),
    });
    api.transfers.mockResolvedValueOnce({ items: [transfer("first")], nextCursor: "next" });
    api.transfers.mockResolvedValueOnce({ items: [transfer("second")], nextCursor: null });
    renderTransfers();

    expect(await screen.findByText("Transfer first")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Transfer second")).toBeInTheDocument();
    expect(screen.queryByText("Transfer first")).not.toBeInTheDocument();
    expect(api.transfers).toHaveBeenCalledWith("bot", expect.objectContaining({ cursor: "next" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(await screen.findByText("Transfer first")).toBeInTheDocument();
    expect(api.transfers).toHaveBeenCalledTimes(2);
  });
});
