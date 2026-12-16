import { AxiosError } from "axios";
import { FinanceFeedbackProvider } from "@consumer-finance/web/components/ui/finance-feedback";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ConsumerFinanceAccount,
  ConsumerFinanceInvestment,
  ConsumerFinanceRegularPayment,
  ConsumerFinanceTransaction,
} from "@telegram-system/shared";
import { consumerFinanceApi } from "@consumer-finance/web/lib/api/consumer-finance-api";
import { FinanceTransactionEditor } from "@consumer-finance/web/components/ledger/finance-transaction-editor";
import { reconcileConsumerRegularPaymentPages } from "@consumer-finance/web/lib/cache/consumer-finance-obligations-cache";
import { consumerFinanceInvestmentsApi } from "@consumer-finance/web/lib/api/consumer-finance-investments-api";
import { consumerFinanceObligationsApi } from "@consumer-finance/web/lib/api/consumer-finance-obligations-api";

vi.mock("@consumer-finance/web/lib/api/consumer-finance-api", () => ({
  consumerFinanceApi: {
    createTransaction: vi.fn(),
    updateTransaction: vi.fn(),
  },
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-investments-api", () => ({
  consumerFinanceInvestmentsApi: { list: vi.fn(), addCashFlow: vi.fn() },
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-obligations-api", () => ({
  consumerFinanceObligationsApi: {
    createSharedExpense: vi.fn(),
    updateSharedExpense: vi.fn(),
    debts: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
    regularPayments: vi.fn(),
    confirmRegularPayment: vi.fn(),
    applyOccurrenceAmount: vi.fn(),
  },
}));

beforeEach(() => vi.clearAllMocks());

describe("FinanceTransactionEditor", () => {
  it("reopens a cash refund with its receiving account and updates the same expense", async () => {
    const account: ConsumerFinanceAccount = {
      id: "card", name: "PLN card", iconPresentation: { type: "unicode", value: "💳" },
      type: "CARD", currency: "PLN", openingBalance: "0", balance: "0", defaultCurrency: "PLN",
    };
    const transaction: ConsumerFinanceTransaction = {
      id: "expense", accountId: account.id, type: "EXPENSE", purpose: "ORDINARY", amount: "120",
      currency: "PLN", occurredAt: "2026-12-14T12:00:00Z",
      sharedParticipants: [{ name: "Ana", amount: "30", refund: { accountId: "cash", amount: "7.5" } }],
    };
    vi.mocked(consumerFinanceObligationsApi.updateSharedExpense).mockResolvedValue({ transaction, debts: [] });
    render(
      <FinanceFeedbackProvider><QueryClientProvider client={new QueryClient()}>
        <FinanceTransactionEditor botId="bot" editing={transaction} locale="en" timezone="UTC"
          accounts={[account, { ...account, id: "cash", name: "EUR cash", currency: "EUR" }]}
          categories={[]} onSaved={vi.fn()} onClose={vi.fn()} />
      </QueryClientProvider></FinanceFeedbackProvider>,
    );
    expect(screen.getByRole("button", { name: "Expense" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /EUR cash/ })).toBeVisible();
    const received = screen.getByLabelText("Received amount");
    expect(received).toHaveValue("7.5");
    fireEvent.change(received, { target: { value: "7,25" } });
    fireEvent.click(screen.getByRole("button", { name: "Save transaction" }));
    await waitFor(() => expect(consumerFinanceObligationsApi.updateSharedExpense).toHaveBeenCalledWith(
      "bot", "expense", expect.objectContaining({
        participants: [expect.objectContaining({ name: "Ana", amount: "30", refund: { accountId: "cash", amount: "7.25" } })],
      }),
    ));
  });

  it("opens the transaction type requested by the global launcher", () => {
    const client = new QueryClient();
    const view = render(
      <FinanceFeedbackProvider><QueryClientProvider client={client}>
        <FinanceTransactionEditor
          botId="bot"
          accounts={[
            {
              id: "a",
              name: "Cash",
              iconPresentation: { type: "unicode", value: "💵" },
              type: "CASH",
              currency: "USD",
              openingBalance: "0",
              balance: "0",
              defaultCurrency: "USD",
            },
          ]}
          categories={[]}
          editing={null}
          locale="en"
          timezone="UTC"
          initiallyOpenType="INCOME"
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />
      </QueryClientProvider></FinanceFeedbackProvider>,
    );
    expect(screen.getByDisplayValue("INCOME")).toBeInTheDocument();
    expect(view.container.querySelector(".lucide-arrow-up")).toHaveClass(
      "text-sky-300",
    );
    expect(
      view.container.querySelector("[data-select-trigger-label]"),
    ).toHaveClass("text-white");
    expect(
      screen.queryByRole("button", { name: "Add expense" }),
    ).not.toBeInTheDocument();
  });

  it.each([["Transfers", "transfer"]] as const)(
    "routes the %s operation to its dedicated editor without creating a basic transaction",
    (label, action) => {
      const client = new QueryClient();
      const onClose = vi.fn();
      const onSpecialAction = vi.fn();
      render(
        <FinanceFeedbackProvider><QueryClientProvider client={client}>
          <FinanceTransactionEditor
            botId="bot"
            accounts={[
              {
                id: "a",
                name: "Cash",
                iconPresentation: { type: "unicode", value: "💵" },
                type: "CASH",
                currency: "USD",
                openingBalance: "0",
                balance: "0",
                defaultCurrency: "USD",
              },
            ]}
            categories={[]}
            editing={null}
            locale="en"
            timezone="UTC"
            initiallyOpenType="EXPENSE"
            onClose={onClose}
            onSaved={vi.fn()}
            onSpecialAction={onSpecialAction}
          />
        </QueryClientProvider></FinanceFeedbackProvider>,
      );

      fireEvent.click(screen.getByRole("button", { name: /Expense/ }));
      fireEvent.click(screen.getByRole("option", { name: new RegExp(label, "i") }));

      expect(onClose).toHaveBeenCalledOnce();
      expect(onSpecialAction).toHaveBeenCalledWith(action);
      expect(consumerFinanceApi.createTransaction).not.toHaveBeenCalled();
    },
  );

  it("loads edit values when the parent switches the keyed editor from create to edit", () => {
    const client = new QueryClient();
    const accounts: ConsumerFinanceAccount[] = [
      {
        id: "a",
        name: "Cash",
        iconPresentation: { type: "unicode", value: "💵" },
        type: "CASH",
        currency: "USD",
        openingBalance: "0",
        balance: "0",
        defaultCurrency: "USD",
      },
    ];
    const editing: ConsumerFinanceTransaction = {
      id: "tx",
      accountId: "a",
      type: "EXPENSE",
      purpose: "ORDINARY",
      amount: "9",
      currency: "USD",
      occurredAt: "2026-01-01T22:00:00.000Z",
      description: "Coffee",
    };
    const props = {
      botId: "bot",
      accounts,
      categories: [],
      locale: "en" as const,
      timezone: "Pacific/Kiritimati",
      onClose: vi.fn(),
      onSaved: vi.fn(),
    };
    const view = render(
      <FinanceFeedbackProvider><QueryClientProvider client={client}>
        <FinanceTransactionEditor
          key="create-transaction"
          {...props}
          editing={null}
        />
      </QueryClientProvider></FinanceFeedbackProvider>,
    );
    view.rerender(
      <FinanceFeedbackProvider><QueryClientProvider client={client}>
        <FinanceTransactionEditor
          key={editing.id}
          {...props}
          editing={editing}
        />
      </QueryClientProvider></FinanceFeedbackProvider>,
    );
    expect(screen.getByDisplayValue("9")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Coffee")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "02.01.2026" }),
    ).toBeInTheDocument();
  });

  it("persists a created expense and reports the authoritative response", async () => {
    const client = new QueryClient();
    const onSaved = vi.fn();
    const created: ConsumerFinanceTransaction = {
      id: "created",
      accountId: "a",
      type: "EXPENSE",
      purpose: "ORDINARY",
      amount: "12.5",
      currency: "USD",
      occurredAt: "2026-08-21T12:00:00.000Z",
    };
    vi.mocked(consumerFinanceApi.createTransaction).mockResolvedValue(created);
    const view = render(
      <FinanceFeedbackProvider><QueryClientProvider client={client}>
        <FinanceTransactionEditor
          botId="bot"
          accounts={[
            {
              id: "a",
              name: "Cash",
              iconPresentation: { type: "unicode", value: "💵" },
              type: "CASH",
              currency: "USD",
              openingBalance: "0",
              balance: "0",
              defaultCurrency: "USD",
            },
          ]}
          categories={[]}
          editing={null}
          locale="en"
          timezone="UTC"
          initiallyOpenType="EXPENSE"
          onClose={vi.fn()}
          onSaved={onSaved}
        />
      </QueryClientProvider></FinanceFeedbackProvider>,
    );
    const amount = view.container.querySelector('input[inputmode="decimal"]')!;
    const save = screen.getByRole("button", { name: "Save transaction" });
    for (const invalid of ["12.", "1e3"]) {
      fireEvent.change(amount, { target: { value: invalid } });
      expect(save).toBeDisabled();
      fireEvent.click(save);
    }
    expect(consumerFinanceApi.createTransaction).not.toHaveBeenCalled();

    fireEvent.change(amount, { target: { value: " 12,5 " } });
    expect(save).toBeEnabled();
    fireEvent.click(save);

    await waitFor(() =>
      expect(consumerFinanceApi.createTransaction).toHaveBeenCalledWith(
        "bot",
        expect.objectContaining({
          accountId: "a",
          type: "EXPENSE",
          amount: "12.5",
        }),
      ),
    );
    expect(onSaved).toHaveBeenCalledWith(created);
  });

  it("records an ordinary expense without an opaque analytics-share field", async () => {
    const created: ConsumerFinanceTransaction = {
      id: "shared-bill",
      accountId: "a",
      type: "EXPENSE",
      purpose: "ORDINARY",
      amount: "100",
      economicAmount: "25",
      necessity: "DISCRETIONARY",
      currency: "PLN",
      occurredAt: "2026-09-11T12:00:00.000Z",
    };
    vi.mocked(consumerFinanceApi.createTransaction).mockResolvedValue(created);
    const view = render(
      <FinanceFeedbackProvider><QueryClientProvider client={new QueryClient()}>
        <FinanceTransactionEditor
          botId="bot"
          accounts={[
            {
              id: "a",
              name: "Card",
              iconPresentation: { type: "unicode", value: "💳" },
              type: "CARD",
              currency: "PLN",
              openingBalance: "0",
              balance: "0",
              defaultCurrency: "PLN",
            },
          ]}
          categories={[]}
          editing={null}
          locale="en"
          timezone="UTC"
          initiallyOpenType="EXPENSE"
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />
      </QueryClientProvider></FinanceFeedbackProvider>,
    );

    const moneyInputs = view.container.querySelectorAll(
      'input[inputmode="decimal"]',
    );
    fireEvent.change(moneyInputs[0]!, { target: { value: "100" } });
    expect(
      screen.getByRole("switch", { name: "Required expense" }),
    ).toHaveAttribute("aria-checked", "false");
    fireEvent.click(screen.getByRole("switch", { name: "Required expense" }));
    expect(
      screen.getByRole("switch", { name: "Required expense" }),
    ).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("button", { name: "Save transaction" }));

    await waitFor(() =>
      expect(consumerFinanceApi.createTransaction).toHaveBeenCalledWith(
        "bot",
        expect.objectContaining({
          amount: "100",
          necessity: "REQUIRED",
        }),
      ),
    );
  });

  it("creates a shared expense and one debt per participant", async () => {
    const client = new QueryClient();
    client.setQueryData(
      ["consumer-finance", "bot", "debts", { status: "OPEN" }],
      { pages: [], pageParams: [] },
    );
    const transaction: ConsumerFinanceTransaction = {
      id: "shared",
      accountId: "a",
      type: "EXPENSE",
      purpose: "ORDINARY",
      amount: "100",
      economicAmount: "25",
      currency: "PLN",
      occurredAt: "2026-09-12T12:00:00.000Z",
    };
    vi.mocked(
      consumerFinanceObligationsApi.createSharedExpense,
    ).mockResolvedValue({
      transaction,
      debts: [],
    });
    const view = render(
      <FinanceFeedbackProvider><QueryClientProvider client={client}>
        <FinanceTransactionEditor
          botId="bot"
          accounts={[
            {
              id: "a",
              name: "Card",
              iconPresentation: { type: "unicode", value: "💳" },
              type: "CARD",
              currency: "PLN",
              openingBalance: "0",
              balance: "0",
              defaultCurrency: "PLN",
            },
          ]}
          categories={[]}
          editing={null}
          locale="en"
          timezone="UTC"
          initiallyOpenType="EXPENSE"
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />
      </QueryClientProvider></FinanceFeedbackProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /My expense/ }));
    fireEvent.click(
      screen.getByRole("option", { name: /Shared expense with repayments/ }),
    );
    expect(screen.getByText(/^The full payment changes/).parentElement).toHaveClass(
      "col-span-2",
    );
    const moneyInputs = view.container.querySelectorAll(
      'input[inputmode="decimal"]',
    );
    fireEvent.change(moneyInputs[0]!, { target: { value: "100" } });
    fireEvent.change(screen.getByLabelText("Person"), {
      target: { value: "Ana" },
    });
    fireEvent.change(screen.getByLabelText("Owes"), {
      target: { value: "75,0" },
    });
    expect(screen.getByLabelText("Owes")).toHaveValue("75.0");
    expect(screen.getByText(/^Allocated:/)).toHaveTextContent(
      "75.00 / 100.00 PLN",
    );
    expect(
      screen.queryByRole("button", { name: "Remove" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add person" }));
    expect(screen.getAllByRole("button", { name: "Remove" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Remove" })).toHaveClass(
      "text-[#a74343]",
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(
      screen.queryByRole("button", { name: "Remove" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Save transaction" }),
    ).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Save transaction" }));

    await waitFor(() =>
      expect(
        consumerFinanceObligationsApi.createSharedExpense,
      ).toHaveBeenCalledWith(
        "bot",
        expect.objectContaining({
          amount: "100",
          ownShare: "25",
          participants: [
            expect.objectContaining({ name: "Ana", amount: "75.0" }),
          ],
        }),
      ),
    );
    expect(
      client.getQueryState([
        "consumer-finance",
        "bot",
        "debts",
        { status: "OPEN" },
      ])?.isInvalidated,
    ).toBe(true);
  });

  it("sends an exact own share for two people and blocks a split above the payment", async () => {
    vi.mocked(consumerFinanceObligationsApi.createSharedExpense).mockResolvedValue({
      transaction: { id: "shared" } as ConsumerFinanceTransaction,
      debts: [],
    });
    const view = render(
      <FinanceFeedbackProvider><QueryClientProvider client={new QueryClient()}>
        <FinanceTransactionEditor
          botId="bot"
          accounts={[
            {
              id: "a",
              name: "Card",
              iconPresentation: { type: "unicode", value: "💳" },
              type: "CARD",
              currency: "PLN",
              openingBalance: "0",
              balance: "0",
              defaultCurrency: "PLN",
            },
          ]}
          categories={[]}
          editing={null}
          locale="en"
          timezone="UTC"
          initiallyOpenType="EXPENSE"
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />
      </QueryClientProvider></FinanceFeedbackProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /My expense/ }));
    fireEvent.click(
      screen.getByRole("option", { name: /Shared expense with repayments/ }),
    );
    const save = screen.getByRole("button", { name: "Save transaction" });
    fireEvent.change(
      view.container.querySelectorAll('input[inputmode="decimal"]')[0]!,
      { target: { value: "1000" } },
    );
    // A new debtor and a second share for someone who already owes money.
    fireEvent.change(screen.getByLabelText("Person"), { target: { value: "Ana" } });
    fireEvent.change(screen.getByLabelText("Owes"), { target: { value: "333,33" } });
    fireEvent.click(screen.getByRole("button", { name: "Add person" }));
    fireEvent.change(screen.getAllByLabelText("Person")[1]!, { target: { value: "Bob" } });
    // 333.33 + 666.68 is one cent more than the payment.
    fireEvent.change(screen.getAllByLabelText("Owes")[1]!, { target: { value: "666.68" } });
    expect(save).toBeDisabled();
    // A pasted amount with a trailing space must not reach the API as is.
    fireEvent.change(screen.getAllByLabelText("Owes")[1]!, { target: { value: "333,33 " } });
    expect(save).toBeEnabled();
    fireEvent.click(save);

    await waitFor(() =>
      expect(consumerFinanceObligationsApi.createSharedExpense).toHaveBeenCalledWith(
        "bot",
        expect.objectContaining({
          amount: "1000",
          // 1000 - (333.33 + 333.33) is 333.34000000000003 in binary floats.
          ownShare: "333.34",
          participants: [
            expect.objectContaining({ name: "Ana", amount: "333.33" }),
            expect.objectContaining({ name: "Bob", amount: "333.33" }),
          ],
        }),
      ),
    );
  });

  describe("save feedback", () => {
    const renderOpen = () =>
      render(
        <FinanceFeedbackProvider>
          <QueryClientProvider client={new QueryClient()}>
            <FinanceTransactionEditor
              botId="bot"
              accounts={[
                {
                  id: "a",
                  name: "Cash",
                  iconPresentation: { type: "unicode", value: "💵" },
                  type: "CASH",
                  currency: "USD",
                  openingBalance: "0",
                  balance: "0",
                  defaultCurrency: "USD",
                },
              ]}
              categories={[]}
              editing={null}
              locale="en"
              timezone="UTC"
              initiallyOpenType="EXPENSE"
              onClose={vi.fn()}
              onSaved={vi.fn()}
            />
          </QueryClientProvider>
        </FinanceFeedbackProvider>,
      );

    it("shows a body loader with a disabled footer, then closes with one saved alert", async () => {
      let resolve!: (v: ConsumerFinanceTransaction) => void;
      vi.mocked(consumerFinanceApi.createTransaction).mockReturnValue(
        new Promise((r) => (resolve = r)),
      );
      const view = renderOpen();
      fireEvent.change(view.container.querySelector('input[inputmode="decimal"]')!, {
        target: { value: "5" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save transaction" }));
      expect(await screen.findByRole("status")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Saving/ })).toBeDisabled();
      expect(screen.queryByText(/processing/i)).not.toBeInTheDocument();
      resolve({
        id: "c", accountId: "a", type: "EXPENSE", purpose: "ORDINARY", amount: "5",
        currency: "USD", occurredAt: "2026-08-21T12:00:00.000Z",
      });
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(screen.getByText("Saved.")).toBeInTheDocument();
    });

    it("keeps the entered amount on error and shows exactly one alert without a loader", async () => {
      vi.mocked(consumerFinanceApi.createTransaction).mockRejectedValue(new Error("offline"));
      const view = renderOpen();
      const amount = view.container.querySelector('input[inputmode="decimal"]')!;
      fireEvent.change(amount, { target: { value: "5" } });
      fireEvent.click(screen.getByRole("button", { name: "Save transaction" }));
      expect(await screen.findAllByText("Could not save. Check the fields and try again.")).toHaveLength(1);
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(amount).toHaveValue("5");
      expect(screen.queryByRole("status", { name: "Loading" })).not.toBeInTheDocument();
    });
  });

  it("keeps the editor open and shows an API mutation failure", async () => {
    vi.mocked(consumerFinanceApi.createTransaction).mockRejectedValue(
      new Error("offline"),
    );
    const view = render(
      <FinanceFeedbackProvider><QueryClientProvider client={new QueryClient()}>
        <FinanceTransactionEditor
          botId="bot"
          accounts={[
            {
              id: "a",
              name: "Cash",
              iconPresentation: { type: "unicode", value: "💵" },
              type: "CASH",
              currency: "USD",
              openingBalance: "0",
              balance: "0",
              defaultCurrency: "USD",
            },
          ]}
          categories={[]}
          editing={null}
          locale="en"
          timezone="UTC"
          initiallyOpenType="EXPENSE"
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />
      </QueryClientProvider></FinanceFeedbackProvider>,
    );
    fireEvent.change(
      view.container.querySelector('input[inputmode="decimal"]')!,
      { target: { value: "7" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Save transaction" }));

    expect(
      await screen.findByText(
        "Could not save. Check the fields and try again.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  describe("quick payment of a regular payment", () => {
    const account: ConsumerFinanceAccount = {
      id: "a",
      name: "Cash",
      iconPresentation: { type: "unicode", value: "💵" },
      type: "CASH",
      currency: "USD",
      openingBalance: "0",
      balance: "0",
      defaultCurrency: "USD",
    };
    const payment = {
      id: "rp-1",
      name: "Gym",
      amount: "30.00",
      currency: "USD",
      accountId: "a",
      nextOccurrenceAt: "2026-12-15T00:00:00.000Z",
      version: 3,
      status: "ACTIVE",
    } as ConsumerFinanceRegularPayment;
    const transaction: ConsumerFinanceTransaction = {
      id: "tx-1",
      accountId: "a",
      type: "EXPENSE",
      purpose: "ORDINARY",
      amount: "30.00",
      currency: "USD",
      occurredAt: "2026-12-12T00:00:00.000Z",
    };
    const renderEditor = (onSaved = vi.fn()) => {
      vi.mocked(consumerFinanceObligationsApi.regularPayments).mockResolvedValue({
        items: [payment],
        nextCursor: null,
      });
      render(
        <FinanceFeedbackProvider><QueryClientProvider client={new QueryClient()}>
          <FinanceTransactionEditor
            botId="bot"
            accounts={[account]}
            categories={[]}
            editing={null}
            locale="en"
            timezone="UTC"
            initiallyOpenType="EXPENSE"
            onClose={vi.fn()}
            onSaved={onSaved}
          />
        </QueryClientProvider></FinanceFeedbackProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: /My expense/ }));
      fireEvent.click(screen.getByRole("option", { name: /Pay a regular payment/ }));
    };
    const pickPayment = async () => {
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /Choose a payment/ })).toBeEnabled(),
      );
      fireEvent.click(screen.getByRole("button", { name: /Choose a payment/ }));
      fireEvent.click(await screen.findByRole("option", { name: /Gym/ }));
    };

    it("confirms the selected occurrence directly without creating a plain transaction", async () => {
      vi.mocked(consumerFinanceObligationsApi.confirmRegularPayment).mockResolvedValue({
        regularPayment: payment,
        occurrence: {} as never,
        transaction,
        duplicate: false,
        futureAmountUpdateRequired: false,
      });
      const onSaved = vi.fn();
      renderEditor(onSaved);
      await pickPayment();
      fireEvent.click(screen.getByRole("button", { name: "Save transaction" }));
      await waitFor(() => expect(onSaved).toHaveBeenCalledWith(transaction));
      expect(consumerFinanceObligationsApi.confirmRegularPayment).toHaveBeenCalledWith(
        "bot",
        "rp-1",
        expect.objectContaining({
          expectedOccurrenceAt: payment.nextOccurrenceAt,
          expectedVersion: 3,
          amount: "30.00",
          accountId: "a",
        }),
      );
      expect(consumerFinanceApi.createTransaction).not.toHaveBeenCalled();
    });

    it.each([false, true])("changes the template only with consent (%s)", async (apply) => {
      const advanced = { ...payment, version: 4 };
      const paid = { ...transaction, amount: "0.01" };
      vi.mocked(consumerFinanceObligationsApi.confirmRegularPayment).mockResolvedValue({
        regularPayment: advanced,
        occurrence: { id: "occurrence-1" } as never,
        transaction: paid,
        duplicate: false,
        futureAmountUpdateRequired: true,
      });
      vi.mocked(consumerFinanceObligationsApi.applyOccurrenceAmount).mockResolvedValue({
        ...advanced,
        amount: paid.amount,
        version: 5,
      });
      const onSaved = vi.fn();
      renderEditor(onSaved);
      await pickPayment();
      const amount = screen.getByDisplayValue(payment.amount);
      const save = screen.getByRole("button", { name: "Save transaction" });
      for (const invalid of ["0", "-0.01", "0,00"]) {
        fireEvent.change(amount, { target: { value: invalid } });
        expect(save).toBeDisabled();
      }
      fireEvent.change(amount, { target: { value: "0,01" } });
      fireEvent.click(save);
      const choice = await screen.findByRole("button", {
        name: apply ? "Yes, update future payments" : "No, keep the scheduled amount",
      });
      expect(consumerFinanceObligationsApi.applyOccurrenceAmount).not.toHaveBeenCalled();
      fireEvent.click(choice);
      await waitFor(() => expect(onSaved).toHaveBeenCalledWith(paid));
      expect(consumerFinanceObligationsApi.confirmRegularPayment).toHaveBeenCalledTimes(1);
      expect(consumerFinanceObligationsApi.confirmRegularPayment).toHaveBeenCalledWith(
        "bot", payment.id, expect.objectContaining({ amount: "0.01" }),
      );
      if (apply) {
        expect(consumerFinanceObligationsApi.applyOccurrenceAmount).toHaveBeenCalledWith(
          "bot", payment.id, "occurrence-1", { expectedVersion: 4 },
        );
      } else {
        expect(consumerFinanceObligationsApi.applyOccurrenceAmount).not.toHaveBeenCalled();
      }
    });

    it.each([
      [409, "Regular payment version has changed", /select it again/i],
      [404, "Finance account not found", /account is unavailable or archived/i],
    ])("explains payment error %s", async (status, message, feedback) => {
      const error = new AxiosError(message);
      error.response = { status, data: { message } } as typeof error.response;
      vi.mocked(consumerFinanceObligationsApi.confirmRegularPayment).mockRejectedValue(error);
      const onSaved = vi.fn();
      renderEditor(onSaved);
      await pickPayment();
      fireEvent.click(screen.getByRole("button", { name: "Save transaction" }));
      expect(await screen.findByText(feedback)).toBeInTheDocument();
      expect(onSaved).not.toHaveBeenCalled();
    });

    it("keeps the shared regular-payments cache reconcilable after the picker loads", async () => {
      const client = new QueryClient();
      vi.mocked(consumerFinanceObligationsApi.regularPayments).mockResolvedValue({
        items: [payment],
        nextCursor: null,
      });
      render(
        <FinanceFeedbackProvider><QueryClientProvider client={client}>
          <FinanceTransactionEditor
            botId="bot"
            accounts={[account]}
            categories={[]}
            editing={null}
            locale="en"
            timezone="UTC"
            initiallyOpenType="EXPENSE"
            onClose={vi.fn()}
            onSaved={vi.fn()}
          />
        </QueryClientProvider></FinanceFeedbackProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: /My expense/ }));
      fireEvent.click(screen.getByRole("option", { name: /Pay a regular payment/ }));
      await waitFor(() =>
        expect(consumerFinanceObligationsApi.regularPayments).toHaveBeenCalled(),
      );
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /Choose a payment/ })).toBeEnabled(),
      );
      expect(() =>
        reconcileConsumerRegularPaymentPages(client, "bot", { ...payment, version: 4 }),
      ).not.toThrow();
    });

    it("is offered only for a new expense", () => {
      render(
        <FinanceFeedbackProvider><QueryClientProvider client={new QueryClient()}>
          <FinanceTransactionEditor
            botId="bot"
            accounts={[account]}
            categories={[]}
            editing={null}
            locale="en"
            timezone="UTC"
            initiallyOpenType="INCOME"
            onClose={vi.fn()}
            onSaved={vi.fn()}
          />
        </QueryClientProvider></FinanceFeedbackProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: /Actual income/ }));
      expect(
        screen.queryByRole("option", { name: /Pay a regular payment/ }),
      ).not.toBeInTheDocument();
    });

    it("cannot be saved until a payment is chosen or when the amount is zero", async () => {
      renderEditor();
      const save = screen.getByRole("button", { name: "Save transaction" });
      expect(save).toBeDisabled();
      await pickPayment();
      expect(save).toBeEnabled();
      fireEvent.change(screen.getByDisplayValue("30.00"), { target: { value: "0" } });
      expect(save).toBeDisabled();
      expect(consumerFinanceObligationsApi.confirmRegularPayment).not.toHaveBeenCalled();
    });

    it("shows an error and keeps the modal open when confirmation fails", async () => {
      vi.mocked(consumerFinanceObligationsApi.confirmRegularPayment).mockRejectedValue(
        new Error("stale"),
      );
      const onSaved = vi.fn();
      renderEditor(onSaved);
      await pickPayment();
      fireEvent.click(screen.getByRole("button", { name: "Save transaction" }));
      expect(await screen.findByText(/Could not save/)).toBeInTheDocument();
      expect(onSaved).not.toHaveBeenCalled();
    });
  });

  describe("quick investment contribution", () => {
    const account: ConsumerFinanceAccount = {
      id: "a",
      name: "Cash",
      iconPresentation: { type: "unicode", value: "💵" },
      type: "CASH",
      currency: "USD",
      openingBalance: "0",
      balance: "0",
      defaultCurrency: "USD",
    };
    const eurAccount = { ...account, id: "e", name: "Euro", currency: "EUR" };
    const investment = {
      id: "inv-1",
      name: "Index fund",
      currency: "USD",
      status: "ACTIVE",
    } as ConsumerFinanceInvestment;
    const transaction: ConsumerFinanceTransaction = {
      id: "tx-9",
      accountId: "a",
      type: "EXPENSE",
      purpose: "INVESTMENT_CONTRIBUTION",
      amount: "100",
      currency: "USD",
      occurredAt: "2026-12-12T00:00:00.000Z",
    };
    const renderEditor = (onSaved = vi.fn()) => {
      vi.mocked(consumerFinanceInvestmentsApi.list).mockResolvedValue({
        items: [investment],
        nextCursor: null,
      });
      render(
        <FinanceFeedbackProvider><QueryClientProvider client={new QueryClient()}>
          <FinanceTransactionEditor
            botId="bot"
            accounts={[eurAccount, account]}
            categories={[]}
            editing={null}
            locale="en"
            timezone="UTC"
            initiallyOpenType="EXPENSE"
            onClose={vi.fn()}
            onSaved={onSaved}
          />
        </QueryClientProvider></FinanceFeedbackProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: /My expense/ }));
      fireEvent.click(screen.getByRole("option", { name: /Investment contribution/ }));
    };
    const pickInvestment = async () => {
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /Choose an investment/ })).toBeEnabled(),
      );
      fireEvent.click(screen.getByRole("button", { name: /Choose an investment/ }));
      fireEvent.click(await screen.findByRole("option", { name: /Index fund/ }));
    };

    it("adds a contribution cash flow in the investment currency", async () => {
      vi.mocked(consumerFinanceInvestmentsApi.addCashFlow).mockResolvedValue({
        investment,
        transaction,
      });
      const onSaved = vi.fn();
      renderEditor(onSaved);
      await pickInvestment();
      fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "100" } });
      fireEvent.click(screen.getByRole("button", { name: "Save transaction" }));
      await waitFor(() => expect(onSaved).toHaveBeenCalledWith(transaction));
      expect(consumerFinanceInvestmentsApi.addCashFlow).toHaveBeenCalledWith(
        "bot",
        "inv-1",
        expect.objectContaining({
          kind: "CONTRIBUTION",
          accountId: "a",
          amount: "100",
          idempotencyKey: expect.any(String),
        }),
      );
      expect(consumerFinanceApi.createTransaction).not.toHaveBeenCalled();
    });

    it("requires an investment and a positive amount", async () => {
      renderEditor();
      const save = screen.getByRole("button", { name: "Save transaction" });
      expect(save).toBeDisabled();
      await pickInvestment();
      expect(save).toBeDisabled(); // amount still empty
      fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "0" } });
      expect(save).toBeDisabled();
      expect(consumerFinanceInvestmentsApi.addCashFlow).not.toHaveBeenCalled();
    });

    it("keeps the modal open and shows an error when the contribution fails", async () => {
      vi.mocked(consumerFinanceInvestmentsApi.addCashFlow).mockRejectedValue(new Error("x"));
      const onSaved = vi.fn();
      renderEditor(onSaved);
      await pickInvestment();
      fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "50" } });
      fireEvent.click(screen.getByRole("button", { name: "Save transaction" }));
      expect(await screen.findByText(/Could not save/)).toBeInTheDocument();
      expect(onSaved).not.toHaveBeenCalled();
    });
  });
});
