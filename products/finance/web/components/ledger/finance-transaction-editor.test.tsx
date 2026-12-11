import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ConsumerFinanceAccount,
  ConsumerFinanceDebt,
  ConsumerFinanceTransaction,
} from "@telegram-system/shared";
import { consumerFinanceApi } from "@consumer-finance/web/lib/api/consumer-finance-api";
import { FinanceTransactionEditor } from "@consumer-finance/web/components/ledger/finance-transaction-editor";
import { consumerFinanceObligationsApi } from "@consumer-finance/web/lib/api/consumer-finance-obligations-api";

vi.mock("@consumer-finance/web/lib/api/consumer-finance-api", () => ({
  consumerFinanceApi: {
    createTransaction: vi.fn(),
    updateTransaction: vi.fn(),
  },
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-obligations-api", () => ({
  consumerFinanceObligationsApi: { createSharedExpense: vi.fn(), debts: vi.fn() },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(consumerFinanceObligationsApi.debts).mockResolvedValue({
    items: [],
    nextCursor: null,
  });
});

describe("FinanceTransactionEditor", () => {
  it("opens the transaction type requested by the global launcher", () => {
    const client = new QueryClient();
    const view = render(
      <QueryClientProvider client={client}>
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
      </QueryClientProvider>,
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
        <QueryClientProvider client={client}>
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
        </QueryClientProvider>,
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
      <QueryClientProvider client={client}>
        <FinanceTransactionEditor
          key="create-transaction"
          {...props}
          editing={null}
        />
      </QueryClientProvider>,
    );
    view.rerender(
      <QueryClientProvider client={client}>
        <FinanceTransactionEditor
          key={editing.id}
          {...props}
          editing={editing}
        />
      </QueryClientProvider>,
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
      amount: "12.34",
      currency: "USD",
      occurredAt: "2026-08-21T12:00:00.000Z",
    };
    vi.mocked(consumerFinanceApi.createTransaction).mockResolvedValue(created);
    const view = render(
      <QueryClientProvider client={client}>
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
      </QueryClientProvider>,
    );
    fireEvent.change(
      view.container.querySelector('input[inputmode="decimal"]')!,
      { target: { value: "12.34" } },
    );
    expect(
      screen.getByRole("button", { name: "Save transaction" }),
    ).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Save transaction" }));

    await waitFor(() =>
      expect(consumerFinanceApi.createTransaction).toHaveBeenCalledWith(
        "bot",
        expect.objectContaining({
          accountId: "a",
          type: "EXPENSE",
          amount: "12.34",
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
      <QueryClientProvider client={new QueryClient()}>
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
      </QueryClientProvider>,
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
      <QueryClientProvider client={client}>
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
      </QueryClientProvider>,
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

  it("splits one payment between a new person and an existing debt with an exact own share", async () => {
    const debt = (id: string, name: string, extra: Partial<ConsumerFinanceDebt> = {}) =>
      ({
        id,
        name,
        direction: "OWED_TO_ME",
        status: "OPEN",
        amount: "500",
        currency: "PLN",
        hasSettlementHistory: false,
        ...extra,
      }) as ConsumerFinanceDebt;
    vi.mocked(consumerFinanceObligationsApi.debts).mockResolvedValue({
      items: [
        debt("debt-bob", "Bob"),
        debt("debt-usd", "Dollar debt", { currency: "USD" }),
        debt("debt-paid", "Partly repaid", { hasSettlementHistory: true }),
        debt("debt-mine", "I owe", { direction: "I_OWE" }),
      ],
      nextCursor: null,
    });
    vi.mocked(consumerFinanceObligationsApi.createSharedExpense).mockResolvedValue({
      transaction: { id: "shared" } as ConsumerFinanceTransaction,
      debts: [],
    });
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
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
      </QueryClientProvider>,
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
    fireEvent.change(screen.getByLabelText("Person"), { target: { value: " Ana " } });
    fireEvent.change(screen.getByLabelText("Owes"), { target: { value: "333,33" } });
    fireEvent.click(screen.getByRole("button", { name: "Add person" }));
    // Only an open debt owed to the user, in the account currency and without
    // repayments, can receive a share.
    const pickers = await screen.findAllByRole("button", { name: "Who owes this share" });
    fireEvent.click(pickers[1]!);
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual(["New person", "Add to debt: Bob · 500 PLN"]);
    fireEvent.click(screen.getByRole("option", { name: /Add to debt: Bob/ }));
    expect(screen.getAllByLabelText("Person")).toHaveLength(1);
    expect(save).toBeDisabled();
    fireEvent.change(screen.getAllByLabelText("Owes")[1]!, { target: { value: "666.68" } });
    // 333.33 + 666.68 is one cent more than the payment.
    expect(save).toBeDisabled();
    fireEvent.change(screen.getAllByLabelText("Owes")[1]!, { target: { value: "333.33" } });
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
            { name: "Ana", amount: "333.33", dueDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) },
            { debtId: "debt-bob", amount: "333.33" },
          ],
        }),
      ),
    );
  });

  it("keeps the editor open and shows an API mutation failure", async () => {
    vi.mocked(consumerFinanceApi.createTransaction).mockRejectedValue(
      new Error("offline"),
    );
    const view = render(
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
      </QueryClientProvider>,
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
});
