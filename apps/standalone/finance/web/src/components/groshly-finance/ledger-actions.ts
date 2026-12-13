import { consumerFinanceLedgerApi } from "@consumer-finance/web/lib/api/consumer-finance-ledger-api";
import { consumerFinanceObligationsApi } from "@consumer-finance/web/lib/api/consumer-finance-obligations-api";
import type {
  ConsumerFinanceCategory,
  ConsumerFinanceHistoryPage,
  ConsumerFinanceTransaction,
  ConsumerFinanceTransfer,
  ConsumerFinanceTransferPage,
  ConsumerFinanceStartup,
} from "@telegram-system/shared";
import { consumerFinanceKeys } from "@consumer-finance/web/lib/query/consumer-finance-query-keys";
import { parseMoneyInput } from "../../groshly/money-input";
import { splitAmountEqually } from "./category-split";
import { groshlySnapshot } from "./snapshot";
import type { GroshlyReadModel } from "./use-read-model";

export function groshlyCategoryInput(values: Record<string, unknown>) {
  return {
    name: String(values.name ?? "").trim(),
    emoji: values.emoji == null ? null : String(values.emoji),
    type: values.type === "income" ? ("INCOME" as const) : ("EXPENSE" as const),
    parentId: values.parentId ? String(values.parentId) : undefined,
    necessity:
      values.type === "income"
        ? ("UNSPECIFIED" as const)
        : values.necessity === "essential"
          ? ("REQUIRED" as const)
          : values.necessity === "desired"
            ? ("DISCRETIONARY" as const)
            : ("UNSPECIFIED" as const),
  };
}

export function groshlyLedgerActions(botId: string, model: GroshlyReadModel) {
  const {
    financeData,
    groshlyReadKey,
    historyKey,
    transferHistoryKey,
    obligationsKey,
    history,
    transferHistory,
    obligations,
    queryClient,
    refreshSnapshot,
  } = model;

  const archiveEntity = async (input: {
    kind: "account" | "category";
    id: string;
    restore: boolean;
  }) => {
    if (input.kind === "account") {
      if (input.restore) {
        await consumerFinanceLedgerApi.restoreAccount(botId, input.id);
      } else {
        await consumerFinanceLedgerApi.archiveAccount(botId, input.id);
      }
    } else if (input.restore) {
      await consumerFinanceLedgerApi.restoreCategory(botId, input.id);
    } else {
      await consumerFinanceLedgerApi.archiveCategory(botId, input.id);
    }
    return refreshSnapshot();
  };
  const saveCategory = async ({
    id,
    values,
    previous,
  }: {
    id?: string;
    values: Record<string, unknown>;
    previous?: Record<string, unknown> | null;
  }) => {
    if (!financeData.data?.authenticated)
      throw new Error("Finance data is unavailable");
    const input = groshlyCategoryInput(values);
    let saved: ConsumerFinanceCategory;
    if (id) {
      // Unchanged emoji/necessity stay out of the payload: the snapshot can
      // only show a placeholder for image icons, and the server rewrites
      // operation necessity whenever necessity is sent.
      const { emoji, necessity, ...rest } = input;
      saved = await consumerFinanceLedgerApi.updateCategory(botId, id, {
        ...rest,
        parentId: input.parentId ?? null,
        ...(values.emoji === previous?.emoji ? {} : { emoji }),
        ...(values.necessity === previous?.necessity ? {} : { necessity }),
      });
    } else saved = await consumerFinanceLedgerApi.createCategory(botId, input);
    // The write is committed: make the cache authoritative with the response
    // so a retry cannot create a duplicate.
    await queryClient.cancelQueries({ queryKey: groshlyReadKey });
    const live =
      queryClient.getQueryData<ConsumerFinanceStartup>(groshlyReadKey);
    if (!live?.authenticated) return refreshSnapshot();
    const nextFinance = {
      ...live,
      categories: live.categories.some((row) => row.id === saved.id)
        ? live.categories.map((row) => (row.id === saved.id ? saved : row))
        : [...live.categories, saved],
    };
    queryClient.setQueryData(groshlyReadKey, nextFinance);
    // A necessity change makes the server reclassify the category's past
    // operations. Reconcile that history separately from the write result: a
    // failed refresh must neither fail the save nor invite a duplicate Save.
    if (id && values.necessity !== previous?.necessity) {
      void Promise.allSettled([
        queryClient.invalidateQueries({
          queryKey: consumerFinanceKeys.transactionLists(botId),
        }),
        queryClient.invalidateQueries({
          queryKey: consumerFinanceKeys.dashboardRoot(botId),
        }),
        queryClient.invalidateQueries({
          queryKey: consumerFinanceKeys.analyticsRoot(botId),
        }),
      ]);
    }
    // No re-read: the response is the server truth for this row, and a failed
    // refetch would flip the whole app into its startup-error screen.
    return groshlySnapshot({
      ...nextFinance,
      transactions: queryClient.getQueryData<ConsumerFinanceHistoryPage>(
        historyKey,
      ) ?? { items: [], nextCursor: null },
      transfers:
        queryClient.getQueryData<ConsumerFinanceTransferPage>(
          transferHistoryKey,
        ),
      obligations:
        queryClient.getQueryData<NonNullable<typeof obligations.data>>(
          obligationsKey,
        ) ?? obligations.data,
    });
  };
  const saveLedgerEntry = async (input: {
    draft: {
      accountId: string;
      amount: string | number;
      categoryId?: string | null;
      /** Extra categories of one expense; the amount is split equally. */
      extraCategoryIds?: string[];
      /** The edited expense was split; a single category must clear its items. */
      hadSplits?: boolean;
      date?: string;
      emoji?: string | null;
      fromId: string;
      necessity?: string;
      receivedAmount?: string | number;
      sharedEnabled?: boolean;
      sharedRows?: {
        amount: string | number;
        person?: string;
        debtId?: string;
      }[];
      title: string;
      toId: string;
      type: string;
    };
    editing?: { id: string; accountId?: string; sourceAmount?: string; sourceOccurredAt?: string } | null;
    recurring?: {
      id: string;
      expectedOccurrenceAt: string;
      expectedVersion: number;
    };
  }) => {
    if (!financeData.data?.authenticated)
      throw new Error("Finance data is unavailable");
    const { draft, editing, recurring } = input;
    const occurredAt = `${draft.date || new Date().toISOString().slice(0, 10)}T12:00:00.000Z`;
    let savedTransaction: ConsumerFinanceTransaction | undefined;
    let savedTransfer: ConsumerFinanceTransfer | undefined;
    if (recurring) {
      await consumerFinanceObligationsApi.confirmRegularPayment(
        botId,
        recurring.id,
        {
          expectedOccurrenceAt: recurring.expectedOccurrenceAt,
          expectedVersion: recurring.expectedVersion,
          amount: String(draft.amount),
          accountId: draft.accountId,
          categoryId: draft.categoryId || null,
          description: draft.title,
          emoji: draft.emoji,
          occurredAt,
          ...(draft.necessity
            ? {
                necessity:
                  draft.necessity === "essential"
                    ? "REQUIRED"
                    : draft.necessity === "desired"
                      ? "DISCRETIONARY"
                      : "UNSPECIFIED",
              }
            : {}),
        },
      );
    } else if (draft.type === "transfer") {
      const payload = {
        fromAccountId: draft.fromId,
        toAccountId: draft.toId,
        amount: String(draft.amount),
        toAmount: String(draft.receivedAmount),
        description: draft.title,
        occurredAt,
      };
      if (editing?.id)
        savedTransfer = await consumerFinanceLedgerApi.updateTransfer(
          botId,
          String(editing.id),
          payload,
        );
      else
        savedTransfer = await consumerFinanceLedgerApi.createTransfer(
          botId,
          payload,
        );
    } else if (draft.sharedEnabled) {
      if (editing?.id && (draft.hadSplits || draft.extraCategoryIds?.length || (draft.sharedRows ?? []).some(row => row.debtId && row.debtId !== "new")))
        throw new Error("Only ordinary expenses with new debts can be shared");
      const shares = (draft.sharedRows ?? []).map((row) => ({
        ...row,
        amount: parseMoneyInput(row.amount),
      }));
      if (!shares.length || shares.some((row) => !(row.amount > 0))) {
        throw new Error("Enter a complete positive amount for each participant");
      }
      const debts =
        (
          queryClient.getQueryData<NonNullable<typeof obligations.data>>(
            obligationsKey,
          ) ?? obligations.data
        )?.debts.items ?? [];
      // The own share is not sent: the server derives it exactly, and a float
      // subtraction here (1000 - 666.66) used to make it reject the payment.
      const original = editing ? {
        accountId: editing.accountId,
        amount: editing.sourceAmount,
        occurredAt: editing.sourceOccurredAt,
      } : undefined;
      if (editing && (!original?.accountId || !original.amount || !original.occurredAt))
        throw new Error("SHARED_EXPENSE_SOURCE_UNAVAILABLE");
      const payload = {
        accountId: original?.accountId ?? draft.accountId,
        categoryId: draft.categoryId || undefined,
        amount: original?.amount ?? String(draft.amount),
        description: draft.title,
        occurredAt: original?.occurredAt ?? occurredAt,
        participants: shares.map((row) => {
          const debtId = editing?.id || row.debtId === "new" ? undefined : row.debtId;
          const debt = debtId ? debts.find((item) => item.id === debtId) : undefined;
          if (debtId && debt?.status !== "OPEN")
            throw new Error("The selected debt is no longer available");
          return {
            ...(debtId ? { debtId } : {}),
            name: debt?.name ?? row.person ?? "",
            amount: String(row.amount),
            dueDate: draft.date || new Date().toISOString().slice(0, 10),
          };
        }),
      };
      if (editing?.id)
        await consumerFinanceObligationsApi.convertSharedExpense(botId, editing.id, payload);
      else
        await consumerFinanceObligationsApi.createSharedExpense(botId, payload);
      if (editing?.id) {
        try {
          return await refreshSnapshot();
        } catch {
          throw new Error("SHARED_EXPENSE_SAVED_REFRESH_FAILED");
        }
      }
    } else {
      const splits =
        draft.type === "expense" && draft.categoryId
          ? splitAmountEqually(draft.amount, [
              draft.categoryId,
              ...(draft.extraCategoryIds ?? []),
            ])
          : [];
      const accountCurrency =
        financeData.data.accounts.find((row) => row.id === draft.accountId)
          ?.currency ?? "";
      const payload = {
        accountId: draft.accountId,
        categoryId: draft.categoryId || undefined,
        ...(splits.length > 1
          ? {
              items: splits.map((split) => ({
                displayName: draft.title || "—",
                totalAmount: split.amount,
                currency: accountCurrency,
                categoryId: split.categoryId,
              })),
            }
          : draft.hadSplits && editing?.id
            ? { items: [] }
            : {}),
        type:
          draft.type === "income" ? ("INCOME" as const) : ("EXPENSE" as const),
        amount: String(draft.amount),
        description: draft.title,
        occurredAt,
        ...(draft.necessity
          ? {
              necessity:
                draft.necessity === "essential"
                  ? ("REQUIRED" as const)
                  : draft.necessity === "desired"
                    ? ("DISCRETIONARY" as const)
                    : ("UNSPECIFIED" as const),
            }
          : {}),
      };
      if (editing?.id)
        savedTransaction = await consumerFinanceLedgerApi.updateTransaction(
          botId,
          String(editing.id),
          payload,
        );
      else
        savedTransaction = await consumerFinanceLedgerApi.createTransaction(
          botId,
          payload,
        );
    }
    if (savedTransfer) {
      await queryClient.cancelQueries({ queryKey: transferHistoryKey });
      const currentTransfers =
        queryClient.getQueryData<ConsumerFinanceTransferPage>(
          transferHistoryKey,
        );
      const nextTransfers: ConsumerFinanceTransferPage = {
        items: [
          savedTransfer,
          ...(currentTransfers?.items ?? []).filter(
            (item) => item.id !== savedTransfer?.id,
          ),
        ].sort((left, right) =>
          right.occurredAt.localeCompare(left.occurredAt),
        ),
        nextCursor: currentTransfers?.nextCursor ?? null,
      };
      queryClient.setQueryData(transferHistoryKey, nextTransfers);
      const result = await financeData.refetch({ throwOnError: true });
      if (!result.data?.authenticated)
        throw new Error("Finance data is unavailable");
      return groshlySnapshot({
        ...result.data,
        transactions: queryClient.getQueryData<ConsumerFinanceHistoryPage>(
          historyKey,
        ) ??
          history.data ?? { items: [], nextCursor: null },
        transfers:
          queryClient.getQueryData<ConsumerFinanceTransferPage>(
            transferHistoryKey,
          ) ?? nextTransfers,
        obligations:
          queryClient.getQueryData<NonNullable<typeof obligations.data>>(
            obligationsKey,
          ) ?? obligations.data,
      });
    }
    if (savedTransaction) {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: groshlyReadKey }),
        queryClient.cancelQueries({ queryKey: historyKey }),
      ]);
      const currentFinance =
        queryClient.getQueryData<ConsumerFinanceStartup>(groshlyReadKey);
      if (!currentFinance?.authenticated)
        throw new Error("Finance data is unavailable");
      const currentHistory =
        queryClient.getQueryData<ConsumerFinanceHistoryPage>(historyKey);
      const previous = currentHistory?.items.find(
        (item) => item.id === savedTransaction.id,
      );
      const nextHistory: ConsumerFinanceHistoryPage = {
        items: [
          savedTransaction,
          ...(currentHistory?.items ?? []).filter(
            (item) => item.id !== savedTransaction.id,
          ),
        ],
        nextCursor: currentHistory?.nextCursor ?? null,
      };
      const accountDelta = (
        transaction: ConsumerFinanceTransaction,
        sign: number,
      ) =>
        (transaction.type === "INCOME" ? 1 : -1) *
        Number(transaction.amount) *
        sign;
      const nextFinance = {
        ...currentFinance,
        accounts: currentFinance.accounts.map((account) => {
          const change =
            (previous?.accountId === account.id
              ? accountDelta(previous, -1)
              : 0) +
            (savedTransaction?.accountId === account.id
              ? accountDelta(savedTransaction, 1)
              : 0);
          return change
            ? {
                ...account,
                balance: (
                  Math.round((Number(account.balance) + change) * 100) / 100
                ).toFixed(2),
              }
            : account;
        }),
      };
      queryClient.setQueryData(groshlyReadKey, nextFinance);
      queryClient.setQueryData(historyKey, nextHistory);
      if (!currentHistory)
        void queryClient.invalidateQueries({
          queryKey: historyKey,
          refetchType: "active",
        });
      return groshlySnapshot({
        ...nextFinance,
        transactions: nextHistory,
        transfers: transferHistory.data,
        obligations:
          queryClient.getQueryData<NonNullable<typeof obligations.data>>(
            obligationsKey,
          ) ?? obligations.data,
      });
    }
    return refreshSnapshot();
  };
  const deleteLedgerEntry = async ({
    id,
    type,
    growthDebtId,
  }: {
    id: string;
    type: string;
    growthDebtId?: string;
  }) => {
    if (type === "transfer") {
      await consumerFinanceLedgerApi.deleteTransfer(botId, id);
      return refreshSnapshot();
    }
    if (growthDebtId) {
      await consumerFinanceObligationsApi.deleteSharedExpense(botId, growthDebtId, id);
      return refreshSnapshot();
    }
    await consumerFinanceLedgerApi.deleteTransaction(botId, id);
    await Promise.all([
      queryClient.cancelQueries({ queryKey: groshlyReadKey }),
      queryClient.cancelQueries({ queryKey: historyKey }),
    ]);
    const currentFinance =
      queryClient.getQueryData<ConsumerFinanceStartup>(groshlyReadKey);
    const currentHistory =
      queryClient.getQueryData<ConsumerFinanceHistoryPage>(historyKey);
    const removed = currentHistory?.items.find((item) => item.id === id);
    if (!currentHistory || !removed || !currentFinance?.authenticated)
      return refreshSnapshot();
    const nextHistory = {
      ...currentHistory,
      items: currentHistory.items.filter((item) => item.id !== id),
    };
    const delta = (removed.type === "INCOME" ? -1 : 1) * Number(removed.amount);
    const nextFinance = {
      ...currentFinance,
      accounts: currentFinance.accounts.map((account) =>
        account.id === removed.accountId
          ? {
              ...account,
              balance: (
                Math.round((Number(account.balance) + delta) * 100) / 100
              ).toFixed(2),
            }
          : account,
      ),
    };
    queryClient.setQueryData(groshlyReadKey, nextFinance);
    queryClient.setQueryData(historyKey, nextHistory);
    return groshlySnapshot({
      ...nextFinance,
      transactions: nextHistory,
      transfers: transferHistory.data,
      obligations:
        queryClient.getQueryData<NonNullable<typeof obligations.data>>(
          obligationsKey,
        ) ?? obligations.data,
    });
  };

  return { archiveEntity, saveCategory, saveLedgerEntry, deleteLedgerEntry };
}
