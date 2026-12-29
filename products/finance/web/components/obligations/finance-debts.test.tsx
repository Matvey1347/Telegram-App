import { FinanceFeedbackProvider } from "@consumer-finance/web/components/ui/finance-feedback";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConsumerFinanceDebt } from "@telegram-system/shared";
import { consumerFinanceKeys } from "@consumer-finance/web/lib/query/consumer-finance-query-keys";
import { FinanceDebts } from "@consumer-finance/web/components/obligations/finance-debts";

const api = vi.hoisted(() => ({
  debts: vi.fn(),
  createDebt: vi.fn(),
  updateDebt: vi.fn(),
  deleteDebt: vi.fn(),
  settleDebt: vi.fn(),
  accounts: vi.fn(),
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-obligations-api", () => ({
  consumerFinanceObligationsApi: api,
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-ledger-api", () => ({
  consumerFinanceLedgerApi: { accounts: api.accounts },
}));

const debt: ConsumerFinanceDebt = {
  id: "debt-1",
  direction: "I_OWE",
  status: "OPEN",
  name: "Alex",
  amount: "42",
  currency: "USD",
  accountId: "cash",
  account: {
    id: "cash",
    name: "Cash wallet",
    currency: "USD",
    iconPresentation: { type: "unicode", value: "💵" },
  },
  dueAt: "2026-09-01T00:00:00.000Z",
  scheduleTimezone: "UTC",
  note: "Dinner",
  isOverdue: true,
  version: 1,
  createdAt: "2026-08-01T00:00:00.000Z",
  updatedAt: "2026-08-01T00:00:00.000Z",
};

function renderDebts(onQuickCreateClose?: () => void) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return {
    client,
    ...render(
      <FinanceFeedbackProvider>
      <QueryClientProvider client={client}>
        <FinanceDebts
          botId="bot" profileId="profile" locale="en" timezone="UTC"
          onQuickCreateClose={onQuickCreateClose}
        />
      </QueryClientProvider>
      </FinanceFeedbackProvider>,
    ),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  api.debts.mockResolvedValue({ items: [debt], nextCursor: null });
  api.accounts.mockResolvedValue([{ ...debt.account, archivedAt: null }]);
});

describe("FinanceDebts", () => {
  it("explains an import conflict and retries the same repayment command", async () => {
    api.settleDebt.mockRejectedValueOnce({ isAxiosError: true, response: { status: 409, data: { code: "FINANCE_IMPORT_IN_PROGRESS" } } })
      .mockResolvedValueOnce({ debt: { ...debt, amount: "30", version: 2 }, duplicate: false,
        transaction: { id: "settlement", accountId: "cash", type: "EXPENSE", amount: "12", currency: "USD", occurredAt: "2026-09-08T00:00:00.000Z" } });
    renderDebts();
    fireEvent.click(await screen.findByRole("button", { name: "Settle" }));
    const dialog = screen.getByRole("dialog");
    const submit = within(dialog).getByRole("button", { name: "Create transaction" });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.change(within(dialog).getByLabelText("Amount"), { target: { value: "12" } });
    fireEvent.click(submit);
    expect(await within(dialog).findByText("Import is in progress. Please try again in a minute.")).toBeInTheDocument();
    expect(screen.queryByText(/previous repayment has an unconfirmed result/i)).not.toBeInTheDocument();
    fireEvent.click(await within(dialog).findByRole("button", { name: "Check / retry repayment" }));
    await waitFor(() => expect(api.settleDebt).toHaveBeenCalledTimes(2));
    expect(api.settleDebt.mock.calls[1]).toEqual(api.settleDebt.mock.calls[0]);
  });

  it("renders embedded summaries and an explicit overdue state without row reads", async () => {
    renderDebts();

    expect(await screen.findByText("Alex")).toBeInTheDocument();
    expect(screen.getByText(/Overdue/)).toHaveClass("text-rose-300");
    expect(screen.getByText(/Cash wallet/)).toBeInTheDocument();
    expect(api.accounts).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Add debt" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(api.accounts).toHaveBeenCalledOnce());
  });

  it("settles an existing debt from quick creation and retries with the same command", async () => {
    const onClose = vi.fn();
    api.settleDebt.mockRejectedValueOnce(new Error("response lost")).mockResolvedValueOnce({
      debt: { ...debt, amount: "30", version: 2 },
      duplicate: false,
      transaction: {
        id: "quick-settlement", accountId: "cash", type: "EXPENSE", amount: "12",
        currency: "USD", occurredAt: "2026-09-08T00:00:00.000Z",
      },
    });
    renderDebts(onClose);

    const chooser = screen.getByRole("dialog", { name: "Add debt" });
    expect(api.debts).not.toHaveBeenCalled();
    fireEvent.click(within(chooser).getByRole("button", { name: /new debt/i }));
    fireEvent.click(within(chooser).getByRole("option", { name: /settlement of an existing debt/i }));
    const create = within(chooser).getByRole("button", { name: "Create transaction" });
    expect(create).toBeDisabled();
    const chooseDebt = within(chooser).getByRole("button", { name: "Choose a debt" });
    await waitFor(() => expect(chooseDebt).toBeEnabled());
    fireEvent.click(chooseDebt);
    fireEvent.click(await within(chooser).findByRole("option", { name: /Alex/ }));
    fireEvent.click(create);

    const confirmation = screen.getByRole("dialog");
    const submit = within(confirmation).getByRole("button", { name: "Create transaction" });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.change(within(confirmation).getByLabelText("Amount"), { target: { value: "12" } });
    fireEvent.click(submit);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(await within(confirmation).findByRole("button", { name: "Check / retry repayment" }));

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(api.settleDebt).toHaveBeenCalledTimes(2);
    expect(api.settleDebt.mock.calls[0]).toEqual([
      "bot", debt.id, expect.objectContaining({ accountId: "cash", amount: "12", clientCommandId: expect.any(String) }),
    ]);
    expect(api.settleDebt.mock.calls[1]).toEqual(api.settleDebt.mock.calls[0]);
    expect(api.createDebt).not.toHaveBeenCalled();
  });

  it("settles through confirmation", async () => {
    api.debts
      .mockResolvedValueOnce({ items: [debt], nextCursor: null })
      .mockResolvedValue({ items: [], nextCursor: null });
    api.settleDebt.mockResolvedValue({
      debt: { ...debt, status: "SETTLED", isOverdue: false },
      duplicate: false,
      transaction: {
        id: "transaction",
        accountId: "cash",
        type: "EXPENSE",
        amount: "42",
        currency: "USD",
        occurredAt: "2026-09-08T00:00:00.000Z",
      },
    });
    renderDebts();
    fireEvent.click(await screen.findByRole("button", { name: "Settle" }));
    const dialog = screen.getByRole("dialog");
    const create = within(dialog).getByRole("button", { name: "Create transaction" });
    await waitFor(() => expect(create).toBeEnabled());
    const amount = within(dialog).getByRole("textbox", { name: "Amount" }) as HTMLInputElement;
    for (const invalid of ["12.", "1e3"]) {
      fireEvent.change(amount, { target: { value: invalid } });
      expect(amount).toHaveAttribute("aria-invalid", "true");
      expect(screen.getByText(/enter a positive amount/i)).toBeInTheDocument();
      fireEvent.submit(amount.form!);
      expect(api.settleDebt).not.toHaveBeenCalled();
    }
    fireEvent.change(amount, { target: { value: "12,500" } });
    fireEvent.click(create);

    await waitFor(() =>
      expect(api.settleDebt).toHaveBeenCalledWith("bot", "debt-1", {
        clientCommandId: expect.any(String),
        accountId: "cash",
        amount: "12.500",
        settlementDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      }),
    );
    expect(await screen.findByText("No open debts.")).toBeInTheDocument();
  });

  it("retries the exact command after a lost response and screen remount, without reverting a newer debt", async () => {
    api.settleDebt.mockRejectedValueOnce(new Error("response lost"));
    const { unmount } = renderDebts();
    fireEvent.click(await screen.findByRole("button", { name: "Settle" }));
    const dialog = screen.getByRole("dialog");
    const create = within(dialog).getByRole("button", { name: "Create transaction" });
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.change(within(dialog).getByLabelText("Amount"), { target: { value: "12" } });
    fireEvent.click(create);
    await within(dialog).findByRole("button", { name: "Check / retry repayment" });
    expect(await screen.findByText(/could not be/i)).toBeInTheDocument();
    const first = api.settleDebt.mock.calls[0];
    unmount();

    const newer = { ...debt, version: 3, amount: "15" };
    api.debts.mockResolvedValue({ items: [newer], nextCursor: null });
    api.settleDebt.mockResolvedValueOnce({
      debt: { ...debt, version: 2, amount: "30" },
      duplicate: true,
      transaction: { id: "tx", accountId: "cash", type: "EXPENSE", amount: "12", currency: "USD", occurredAt: "2026-09-08T00:00:00.000Z" },
    });
    const { client } = renderDebts();
    expect(await screen.findByRole("button", { name: "Settle" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Check / retry repayment" }));
    await waitFor(() => expect(api.settleDebt.mock.calls[1]).toEqual(first));
    await waitFor(() => expect(screen.getByRole("button", { name: "Settle" })).toBeEnabled());
    const cached = client.getQueryData<{ pages: Array<{ items: ConsumerFinanceDebt[] }> }>(
      consumerFinanceKeys.debts("bot", { status: "OPEN", limit: 50 }),
    );
    expect(cached?.pages[0]?.items[0]).toMatchObject({ version: 3, amount: "15" });

    // Two deliberate equal payments use separate command IDs.
    api.settleDebt.mockResolvedValueOnce({
      debt: { ...newer, version: 4, amount: "3" },
      duplicate: false,
      transaction: { id: "tx2", accountId: "cash", type: "EXPENSE", amount: "12", currency: "USD", occurredAt: "2026-09-08T00:00:00.000Z" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Settle" }));
    const nextDialog = screen.getByRole("dialog");
    fireEvent.change(within(nextDialog).getByLabelText("Amount"), { target: { value: "12" } });
    const next = within(nextDialog).getByRole("button", { name: "Create transaction" });
    await waitFor(() => expect(next).toBeEnabled());
    fireEvent.click(next);
    await waitFor(() => expect(api.settleDebt).toHaveBeenCalledTimes(3));
    expect(api.settleDebt.mock.calls[2][2].clientCommandId).not.toEqual(first[2].clientCommandId);
  });

  it("does not allow an account denominated in another currency", async () => {
    api.accounts.mockResolvedValue([{ ...debt.account, id: "other", currency: "PLN", archivedAt: null }]);
    renderDebts();
    fireEvent.click(await screen.findByRole("button", { name: "Settle" }));
    const dialog = screen.getByRole("dialog");
    await waitFor(() => expect(within(dialog).getAllByText(/Cross-currency repayment is not supported/)).toHaveLength(2));
    expect(within(dialog).getByRole("button", { name: "Create transaction" })).toBeDisabled();
    expect(api.settleDebt).not.toHaveBeenCalled();
  });

  it("offers a retry after a collection failure", async () => {
    api.debts.mockRejectedValue(new Error("offline"));
    renderDebts();

    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(api.debts).toHaveBeenCalledTimes(2));
  });

  it("deletes a debt in one click and refreshes its linked ledger reads", async () => {
    api.debts
      .mockResolvedValueOnce({ items: [debt], nextCursor: null })
      .mockResolvedValue({ items: [], nextCursor: null });
    api.deleteDebt.mockResolvedValue({ deleted: true });
    const { client } = renderDebts();
    const invalidate = vi.spyOn(client, "invalidateQueries");

    fireEvent.click(await screen.findByRole("button", { name: "Debt actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete debt" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await waitFor(() =>
      expect(api.deleteDebt).toHaveBeenCalledWith("bot", "debt-1"),
    );
    expect(await screen.findByText("No open debts.")).toBeInTheDocument();
    await waitFor(() =>
      expect(invalidate.mock.calls.map(([input]) => input?.queryKey)).toEqual(
        expect.arrayContaining([
          ["consumer-finance", "bot", "debts"],
          ["consumer-finance", "bot", "accounts"],
          ["consumer-finance", "bot", "transactions"],
          ["consumer-finance", "bot", "dashboard"],
          ["consumer-finance", "bot", "analytics"],
        ]),
      ),
    );
  });
});
