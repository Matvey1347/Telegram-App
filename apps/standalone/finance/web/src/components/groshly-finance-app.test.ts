import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { consumerFinanceLedgerApi } from "@consumer-finance/web/lib/api/consumer-finance-ledger-api";
import { consumerFinanceObligationsApi } from "@consumer-finance/web/lib/api/consumer-finance-obligations-api";
import { writeFinanceRateCache } from "@finance-web/groshly/rate-cache";
import { groshlyDebtInput } from "./groshly-finance/planning-actions";
import { groshlyLedgerActions } from "./groshly-finance/ledger-actions";
import { loadMoreGroshly } from "./groshly-finance/load-more";
import {
  groshlyIdentityScope,
  type GroshlyReadModel,
} from "./groshly-finance/use-read-model";
import { groshlySnapshot } from "./groshly-finance/snapshot";

const base = {
  profile: {
    defaultCurrency: "PLN",
    classifyExpenses: true,
    splitExpenses: false,
    defaultExpenseCategoryId: "category-1",
    defaultIncomeCategoryId: null,
    timezone: "Europe/Warsaw",
    locale: "uk" as const,
    telegramUser: { displayName: "Matvey", username: null, avatarUrl: null },
  },
  dashboard: {},
  accounts: [
    {
      id: "account-1",
      name: "Card",
      iconPresentation: { type: "unicode" as const, value: "💳" },
      type: "CARD" as const,
      currency: "PLN",
      balance: "100",
    },
  ],
  categories: [
    {
      id: "category-1",
      name: "Home",
      type: "EXPENSE" as const,
      iconPresentation: { type: "unicode", value: "🏠" },
    },
  ],
  transactions: { items: [] },
};

describe("groshlySnapshot", () => {
  it("keeps the parent of a subcategory so editing does not detach it", () => {
    const snapshot = groshlySnapshot({
      ...base,
      categories: [
        ...base.categories,
        { id: "child", name: "Cafe", type: "EXPENSE" as const, parentId: "category-1", iconPresentation: { type: "unicode", value: "☕" } },
      ],
    }) as { categories: Array<{ id: string; parentId?: string }> };
    expect(snapshot.categories.find((c) => c.id === "child")?.parentId).toBe("category-1");
    expect(snapshot.categories.find((c) => c.id === "category-1")?.parentId).toBeUndefined();
  });
  it("omits cancelled schedules while retaining active and paused payments", () => {
    const payment = { id: "one", name: "Plan", amount: "10", accountId: "account-1", recurrence: "MONTHLY", nextOccurrenceAt: "2026-11-13T12:00:00.000Z", version: 1 };
    const obligations = {
      regularPayments: { items: [{ ...payment, id: "active", status: "ACTIVE" }, { ...payment, id: "paused", status: "PAUSED" }, { ...payment, id: "cancelled", status: "CANCELED" }], nextCursor: null },
      debts: { items: [], nextCursor: null },
      investments: { items: [], nextCursor: null },
    } as unknown as NonNullable<Parameters<typeof groshlySnapshot>[0]["obligations"]>;
    const snapshot = groshlySnapshot({ ...base, obligations }) as { recurring: Array<{ id: string }> };
    expect(snapshot.recurring.map((item) => item.id)).toEqual(["active", "paused"]);
  });

  it.each([
    ["REQUIRED", "essential"],
    ["DISCRETIONARY", "desired"],
    ["UNSPECIFIED", "optional"],
  ] as const)(
    "shows a %s regular payment with the editor's %s expense kind and its local calendar date",
    (necessity, kind) => {
      const payment = { id: "one", name: "Plan", amount: "10", accountId: "account-1", recurrence: "MONTHLY", scheduleTimezone: "Europe/Warsaw", nextOccurrenceAt: "2027-01-14T23:00:00.000Z", status: "ACTIVE", version: 1, necessity };
      const obligations = {
        regularPayments: { items: [payment], nextCursor: null },
        debts: { items: [], nextCursor: null },
        investments: { items: [], nextCursor: null },
      } as unknown as NonNullable<Parameters<typeof groshlySnapshot>[0]["obligations"]>;
      const snapshot = groshlySnapshot({ ...base, obligations }) as { recurring: Array<{ necessity: string; next: string }> };
      expect(snapshot.recurring[0]).toMatchObject({ necessity: kind, next: "2027-01-15" });
    },
  );

  it("dates debt settlements by the profile calendar and separates settled debts", () => {
    const debt = { id: "debt", version: 2, name: "Loan", direction: "I_OWE", status: "SETTLED", amount: "0", currency: "PLN", accountId: "account-1", dueAt: "2027-01-14T23:00:00.000Z",
      settlements: [{ id: "one", amount: "5", occurredAt: "2026-12-27T23:00:00.000Z", counterDebt: null }] };
    const obligations = {
      regularPayments: { items: [], nextCursor: null },
      debts: { items: [debt, { ...debt, id: "open", status: "OPEN" }], nextCursor: null },
      investments: { items: [], nextCursor: null },
    } as unknown as NonNullable<Parameters<typeof groshlySnapshot>[0]["obligations"]>;
    const snapshot = groshlySnapshot({ ...base, profile: { ...base.profile, timezone: "Europe/Warsaw" }, obligations }) as Record<"debts" | "settledDebts", Array<{ id: string; settlements: Array<{ date: string }> }>>;
    expect(snapshot.debts.map(({ id }) => id)).toEqual(["open"]);
    expect(snapshot.settledDebts[0]).toMatchObject({ id: "debt", settlements: [{ date: "2026-12-28" }] });
  });

  it("uses the last confirmed rates after reopening the PWA", () => {
    writeFinanceRateCache({ rates: { UAH: 1, PLN: 11.2, USD: 42, EUR: 49 }, rateDate: "2026-10-28" });
    const snapshot = groshlySnapshot(base) as { rates: Record<string, number>; rateSource: string };
    expect(snapshot.rates.PLN).toBe(11.2);
    expect(snapshot.rateSource).toBe("cached");
    localStorage.removeItem("finance-fx-rates-v1");
  });
  it("maps persisted classification and default-category settings into the app snapshot", () => {
    const snapshot = groshlySnapshot(base) as Record<string, unknown>;
    expect(snapshot).toMatchObject({
      classifyExpenses: true,
      splitExpenses: false,
      defaultExpenseCategoryId: "category-1",
      defaultIncomeCategoryId: null,
    });
  });
  it("isolates persisted snapshots by Telegram user", () => {
    expect(groshlyIdentityScope("user=%7B%22id%22%3A42%7D&hash=signed")).toBe(
      "telegram-user:42",
    );
    expect(groshlyIdentityScope("hash=missing-user")).toBe("unverified");
  });
  it("retains economic amount, purpose, and recorded recurrence for analytics", () => {
    const snapshot = groshlySnapshot({
      ...base,
      transactions: {
        items: [{
          id: "transaction-1",
          accountId: "account-1",
          categoryId: "category-1",
          type: "EXPENSE" as const,
          purpose: "ORDINARY" as const,
          amount: "50",
          economicAmount: "40",
          recurringPaymentId: "regular-1",
          currency: "PLN",
          occurredAt: "2026-10-24T10:00:00Z",
        }],
      },
    }) as { transactions: Array<Record<string, unknown>> };
    expect(snapshot.transactions[0]).toMatchObject({
      purpose: "ORDINARY",
      amount: 50,
      economicAmount: 40,
      recurringId: "regular-1",
    });
  });
  it("includes transfers in the shared activity history with both account amounts", () => {
    const snapshot = groshlySnapshot({
      ...base,
      transfers: {
        nextCursor: "transfer-next",
        items: [{
          id: "transfer-1",
          fromAccountId: "account-1",
          toAccountId: "account-2",
          fromAmount: "40",
          toAmount: "36.5",
          fromCurrency: "PLN",
          toCurrency: "EUR",
          exchangeRate: "0.9125",
          occurredAt: "2026-10-28T10:00:00.000Z",
          description: "Trip",
          fromAccount: {
            id: "account-1",
            name: "Card",
            currency: "PLN",
            iconPresentation: { type: "unicode", value: "💳" },
          },
          toAccount: {
            id: "account-2",
            name: "Euro wallet",
            currency: "EUR",
            iconPresentation: { type: "unicode", value: "💶" },
          },
        }],
      },
    }) as {
      transactions: Array<Record<string, unknown>>;
      cursors: Record<string, unknown>;
    };

    expect(snapshot.transactions).toContainEqual(expect.objectContaining({
      id: "transfer-1",
      type: "transfer",
      fromId: "account-1",
      toId: "account-2",
      amount: 40,
      receivedAmount: 36.5,
      currency: "PLN",
      receivedCurrency: "EUR",
      title: "Trip",
    }));
    expect(snapshot.cursors).toMatchObject({
      transactions: null,
      activity: "transfer-next",
      transferHistory: "transfer-next",
    });
  });
  it("keeps server debts, regular payments, and investments visible", () => {
    const snapshot = groshlySnapshot({
      ...base,
      obligations: {
        debts: {
          nextCursor: null,
          items: [
            {
              id: "debt-1",
              direction: "I_OWE",
              status: "OPEN",
              name: "Alex",
              iconPresentation: { type: "unicode", value: "🤝" },
              amount: "25",
              currency: "PLN",
              accountId: "account-1",
              account: {} as never,
              dueAt: "2026-10-25T00:00:00.000Z",
              scheduleTimezone: "Europe/Warsaw",
              isOverdue: false,
              version: 1,
              createdAt: "2026-10-01T00:00:00.000Z",
              updatedAt: "2026-10-01T00:00:00.000Z",
            },
          ],
        },
        regularPayments: {
          nextCursor: null,
          items: [
            {
              id: "regular-1",
              name: "Internet",
              iconPresentation: { type: "unicode", value: "🌐" },
              amount: "50",
              currency: "PLN",
              accountId: "account-1",
              account: {} as never,
              categoryId: "category-1",
              recurrence: "MONTHLY",
              nextOccurrenceAt: "2026-11-01T00:00:00.000Z",
              scheduleTimezone: "Europe/Warsaw",
              status: "ACTIVE",
              isDue: false,
              version: 1,
              createdAt: "2026-10-01T00:00:00.000Z",
              updatedAt: "2026-10-01T00:00:00.000Z",
            },
          ],
        },
        investments: {
          nextCursor: null,
          items: [
            {
              id: "investment-1",
              name: "ETF",
              type: "SECURITIES",
              currency: "PLN",
              status: "ACTIVE",
              startedAt: "2026-01-01T00:00:00.000Z",
              totalInvested: "500",
              totalReturned: "20",
              currentValue: "560",
              profitLoss: "80",
              returnPercentage: 16,
              createdAt: "2026-01-01T00:00:00.000Z",
              updatedAt: "2026-10-01T00:00:00.000Z",
            },
          ],
        },
      },
    }) as { recurring: unknown[]; debts: unknown[]; investments: unknown[] };

    expect(snapshot.recurring).toHaveLength(1);
    expect(snapshot.debts).toHaveLength(1);
    expect(snapshot.investments).toHaveLength(1);
  });
});

describe("Groshly debt API input", () => {
  it("maps the debt form to the persisted API contract", () => {
    expect(
      groshlyDebtInput({
        direction: "owe",
        name: "  Alex  ",
        emoji: "🚗",
        amount: 250,
        accountId: "account-1",
        due: "2026-11-01",
        notes: "Personal loan",
      }),
    ).toEqual({
      direction: "I_OWE",
      name: "Alex",
      emoji: "🚗",
      amount: "250",
      accountId: "account-1",
      recordTransaction: true,
      dueDate: "2026-11-01",
      note: "Personal loan",
    });
  });

  it("keeps a debt off the account when the form toggle is off", () => {
    expect(groshlyDebtInput({
      direction: "owed", name: "Item", amount: "20",
      accountId: "account-1", due: "2026-11-01", recordTransaction: false,
    }).recordTransaction).toBe(false);
  });
});

describe("Groshly ledger actions", () => {
  it("preserves existing transactions when updating the transfer history", async () => {
    const account = base.accounts[0];
    const recipient = { ...account, id: "account-2", currency: "EUR" };
    const startup = { ...base, authenticated: true, accounts: [account, recipient] };
    const historyKey = ["finance", "history"] as const;
    const transferHistoryKey = ["finance", "transfer-history"] as const;
    const history = {
      data: {
        items: [{
          id: "existing-expense",
          accountId: account.id,
          type: "EXPENSE",
          purpose: "ORDINARY",
          amount: "10",
          currency: account.currency,
          occurredAt: "2026-10-25T12:00:00.000Z",
        }],
        nextCursor: "older-expenses",
      },
    };
    const queryClient = new QueryClient();
    const model = {
      financeData: {
        data: startup,
        refetch: async () => {
          expect(queryClient.getQueryData(transferHistoryKey)).toEqual({
            items: [transfer, ...loadedTransfers],
            nextCursor: "older-transfers",
          });
          queryClient.setQueryData(transferHistoryKey, {
            items: [transfer, ...loadedTransfers, pagedDuringRefetch],
            nextCursor: "next-transfer-page",
          });
          return { data: startup };
        },
      },
      history,
      historyKey,
      transferHistoryKey,
      obligationsKey: ["finance", "obligations"],
      obligations: {},
      queryClient,
    } as unknown as GroshlyReadModel;
    const transfer = {
      id: "new-transfer",
      fromAccountId: account.id,
      toAccountId: recipient.id,
      fromAccount: account,
      toAccount: recipient,
      fromCurrency: account.currency,
      toCurrency: recipient.currency,
      fromAmount: "12",
      toAmount: "2.5",
      exchangeRate: "0.2083",
      occurredAt: "2026-10-26T12:00:00.000Z",
    };
    const response = vi.spyOn(consumerFinanceLedgerApi, "createTransfer").mockResolvedValueOnce(transfer);
    const loadedTransfers = Array.from({ length: 75 }, (_, index) => ({
      ...transfer,
      id: `previous-transfer-${index}`,
      occurredAt: "2026-10-24T12:00:00.000Z",
    }));
    const pagedDuringRefetch = { ...transfer, id: "transfer-from-older-page" };
    queryClient.setQueryData(transferHistoryKey, {
      items: loadedTransfers,
      nextCursor: "older-transfers",
    });

    try {
      const { saveLedgerEntry } = groshlyLedgerActions("test-bot", model);
      const snapshot = await saveLedgerEntry({
        draft: {
          accountId: account.id,
          fromId: account.id,
          toId: recipient.id,
          type: "transfer",
          amount: 12,
          receivedAmount: 2.5,
          title: "Budget",
          date: "2026-10-26",
        },
      });

      expect(response).toHaveBeenCalledWith("test-bot", expect.objectContaining({
        fromAccountId: account.id, toAccountId: recipient.id, amount: "12", toAmount: "2.5",
      }));
      expect(snapshot.transactions).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: transfer.id, type: "transfer", receivedAmount: 2.5 }),
        expect.objectContaining({ id: "existing-expense", type: "expense" }),
        expect.objectContaining({ id: pagedDuringRefetch.id, type: "transfer" }),
      ]));
      expect(snapshot.cursors).toMatchObject({ transactions: "older-expenses" });
      expect(queryClient.getQueryData(transferHistoryKey)).toEqual({
        items: [transfer, ...loadedTransfers, pagedDuringRefetch],
        nextCursor: "next-transfer-page",
      });
    } finally {
      response.mockRestore();
    }
  });

  it("sends one expense chosen for several categories as equally split items", async () => {
    const create = vi
      .spyOn(consumerFinanceLedgerApi, "createTransaction")
      .mockRejectedValueOnce(new Error("stop after payload"));
    const account = base.accounts[0];
    const model = {
      financeData: { data: { ...base, authenticated: true } },
      queryClient: new QueryClient(),
    } as unknown as GroshlyReadModel;
    const draft = {
      accountId: account.id, fromId: account.id, toId: "", type: "expense",
      amount: "100", title: "Market", date: "2026-10-26", categoryId: "cat-a",
    };
    try {
      const { saveLedgerEntry } = groshlyLedgerActions("test-bot", model);
      await expect(
        saveLedgerEntry({ draft: { ...draft, extraCategoryIds: ["cat-b", "cat-c"] } }),
      ).rejects.toThrow("stop after payload");
      const payload = create.mock.calls[0]?.[1];
      expect(payload).toMatchObject({ amount: "100", categoryId: "cat-a" });
      expect(payload?.items?.map((i) => [i.categoryId, i.totalAmount, i.currency])).toEqual([
        ["cat-a", "33.34", account.currency],
        ["cat-b", "33.33", account.currency],
        ["cat-c", "33.33", account.currency],
      ]);
      create.mockRejectedValueOnce(new Error("stop after payload"));
      await expect(saveLedgerEntry({ draft })).rejects.toThrow();
      expect(create.mock.calls[1]?.[1]).not.toHaveProperty("items");
    } finally {
      create.mockRestore();
    }
  });

  it("clears the parts when an edited split expense is reduced to one category", async () => {
    const update = vi
      .spyOn(consumerFinanceLedgerApi, "updateTransaction")
      .mockRejectedValue(new Error("stop after payload"));
    const account = base.accounts[0];
    const model = {
      financeData: { data: { ...base, authenticated: true } },
      queryClient: new QueryClient(),
    } as unknown as GroshlyReadModel;
    const draft = {
      accountId: account.id, fromId: account.id, toId: "", type: "expense",
      amount: "90", title: "Market", date: "2026-10-26", categoryId: "cat-a",
    };
    try {
      const { saveLedgerEntry } = groshlyLedgerActions("test-bot", model);
      await expect(
        saveLedgerEntry({ draft: { ...draft, hadSplits: true, extraCategoryIds: [] }, editing: { id: "tx-1" } }),
      ).rejects.toThrow();
      expect(update.mock.calls[0]?.[2]).toMatchObject({ items: [] });
      await expect(
        saveLedgerEntry({ draft: { ...draft, extraCategoryIds: ["cat-b", "cat-c"] }, editing: { id: "tx-1" } }),
      ).rejects.toThrow();
      expect(update.mock.calls[1]?.[2]?.items?.map((i) => i.totalAmount)).toEqual(["30.00", "30.00", "30.00"]);
      await expect(saveLedgerEntry({ draft, editing: { id: "tx-1" } })).rejects.toThrow();
      expect(update.mock.calls[2]?.[2]).not.toHaveProperty("items");
    } finally {
      update.mockRestore();
    }
  });

  it("saves a shared expense for a new person and a person picked from existing debts", async () => {
    const create = vi
      .spyOn(consumerFinanceObligationsApi, "createSharedExpense")
      .mockResolvedValueOnce({} as never);
    const model = {
      financeData: { data: { ...base, authenticated: true } },
      obligationsKey: ["finance", "obligations"],
      obligations: {
        data: { debts: { items: [{ id: "debt-bob", name: "Bob", status: "OPEN" }] } },
      },
      queryClient: new QueryClient(),
      refreshSnapshot: async () => "refreshed",
    } as unknown as GroshlyReadModel;

    try {
      const { saveLedgerEntry } = groshlyLedgerActions("test-bot", model);
      const draft = {
        accountId: "account-1",
        fromId: "account-1",
        toId: "",
        type: "expense",
        amount: "1000",
        title: "Dinner",
        date: "2026-10-26",
        sharedEnabled: true,
        sharedRows: [
          { amount: "333,33", debtId: "new", person: "Ana" },
          // Picking an existing debt leaves the typed name empty.
          { amount: "333.33", debtId: "debt-bob", person: "" },
        ],
      };
      for (const amount of ["12.", "1e3"]) {
        await expect(saveLedgerEntry({
          draft: { ...draft, sharedRows: [...draft.sharedRows, { amount, person: "Other" }] },
        })).rejects.toThrow("Enter a complete positive amount for each participant");
        expect(create).not.toHaveBeenCalled();
      }
      const snapshot = await saveLedgerEntry({ draft });

      expect(snapshot).toBe("refreshed");
      const payload = create.mock.calls[0]?.[1];
      expect(payload?.participants).toEqual([
        { name: "Ana", amount: "333.33", dueDate: "2026-10-26" },
        { debtId: "debt-bob", name: "Bob", amount: "333.33", dueDate: "2026-10-26" },
      ]);
      await expect(saveLedgerEntry({
        draft: { ...draft, sharedRows: [{ amount: "25", debtId: "missing" }] },
      })).rejects.toThrow("The selected debt is no longer available");
      expect(create).toHaveBeenCalledTimes(1);
      // 1000 - 666.66 is 333.34000000000003 in floats: the server derives it.
      expect(payload).not.toHaveProperty("ownShare");
      expect(payload).toMatchObject({ amount: "1000", accountId: "account-1" });
    } finally {
      create.mockRestore();
    }
  });

  it.each(["current", "changed"] as const)(
    "keeps concurrent Finance cache updates when the paging cursor is %s",
    async (cursorStatus) => {
      const historyKey = ["finance", "ledger"] as const;
      const queryClient = new QueryClient();
      const original = {
        id: "current-expense", accountId: base.accounts[0].id,
        type: "EXPENSE" as const, purpose: "ORDINARY" as const,
        amount: "10", currency: "PLN", occurredAt: "2026-10-25T12:00:00.000Z",
      };
      const initial = { items: [original], nextCursor: "older" };
      queryClient.setQueryData(historyKey, initial);
      const concurrent = { ...original, id: "saved-during-load" };
      const older = { ...original, id: "older-expense" };
      const response = vi.spyOn(consumerFinanceLedgerApi, "transactions").mockImplementationOnce(async () => {
        queryClient.setQueryData(historyKey, {
          items: [concurrent, original],
          nextCursor: cursorStatus === "current" ? "older" : "new-start",
        });
        return { items: [original, older], nextCursor: "next" } as never;
      });
      const model = {
        financeData: { data: { ...base, authenticated: true } },
        history: { data: initial }, transferHistory: {}, obligations: {},
        groshlyReadKey: ["finance", "startup"], historyKey,
        transferHistoryKey: ["finance", "transfers"], obligationsKey: ["finance", "obligations"],
        queryClient,
      } as unknown as GroshlyReadModel;
      try {
        await loadMoreGroshly("test-bot", model, "transactions");
        expect(queryClient.getQueryData(historyKey)).toEqual(cursorStatus === "current"
          ? { items: [concurrent, original, older], nextCursor: "next" }
          : { items: [concurrent, original], nextCursor: "new-start" });
      } finally {
        response.mockRestore();
      }
    },
  );
});
