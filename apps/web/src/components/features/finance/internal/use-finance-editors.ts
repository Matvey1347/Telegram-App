"use client";

import { useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  accountsApi,
  transactionCategoriesApi,
  transactionsApi,
  transfersApi,
  workspaceMembersApi,
  type Account,
  type TransactionCategory,
} from "@/lib/api";
import { patchFinanceAccountCache } from "@/lib/features/finance/account-cache";
import { invalidateFinanceDashboardSummary } from "@/lib/features/finance/finance-dashboard-cache";
import { invalidateTelegramChannelCardSummaries } from "@/lib/features/telegram/telegram-query-invalidation";
import { accountKeys, telegramChannelKeys } from "@/lib/query-keys";
import type { FinanceEditor } from "./finance-overview-editors";
import type { AccountFormValues, CategoryFormValues, TransferFormValues } from "./finance-overview-modals";
import { refreshLinkedAdSaleTransaction } from "./linked-ad-sale-transaction";
import type { InternalTransactionValues } from "./transaction-modal";
import { useFinanceEditorSubmit } from "./use-finance-editor-submit";

/** What was just saved, for the lists of the Finance page: they return to the page that shows it. */
export type SavedFinanceRecord =
  | { kind: "transaction" }
  | { kind: "transfer" }
  | { kind: "category"; category: TransactionCategory; refreshed: TransactionCategory[] };

/**
 * What a Finance editor window reads and how it saves, for the Finance page and for the window
 * opened over any other page. Accounts and members are requested only while a window that needs
 * them is open; `page` names what only the Finance page adds.
 */
export function useFinanceEditors(
  editor: FinanceEditor,
  setEditor: Dispatch<SetStateAction<FinanceEditor>>,
  page: { accountFilterFocused?: boolean; onSaved?: (saved: SavedFinanceRecord) => void } = {},
) {
  const qc = useQueryClient();
  const { onSaved } = page;
  const categoryList = useQuery({
    queryKey: ["transaction-categories-admin", "overview"],
    queryFn: transactionCategoriesApi.listAll,
  });
  const allAccounts = useQuery({
    queryKey: [...accountKeys.accounts(), "select"],
    queryFn: accountsApi.list,
    // The full catalog is only needed for filters and account-bearing editors.
    // Avoid loading it as part of the initial Overview screen.
    enabled:
      Boolean(page.accountFilterFocused) ||
      (editor?.kind === "transaction" && !editor.item?.adSalePayment) ||
      editor?.kind === "transfer" || editor?.kind === "money",
  });
  const transactionMembers = useQuery({
    queryKey: ["workspace-members", "select"],
    queryFn: () => workspaceMembersApi.select(),
    enabled: editor?.kind === "money" || (editor?.kind === "transaction" && !editor.item?.adSalePayment),
  });

  const save = useMutation<unknown, Error, { target: Exclude<FinanceEditor, null>; value: unknown }>({
    mutationFn: ({ target, value }: { target: Exclude<FinanceEditor, null>; value: unknown }) => {
      if (target.kind === "account")
        return target.item
          ? accountsApi.update(target.item.id, value as Record<string, unknown>)
          : accountsApi.create({
              ...(value as AccountFormValues),
              isActive: true,
            });
      if (target.kind === "transaction")
        return target.item
          ? transactionsApi.update(
              target.item.id,
              value as InternalTransactionValues,
            )
          : transactionsApi.create(value as InternalTransactionValues);
      if (target.kind === "category")
        return target.item
          ? transactionCategoriesApi.update(
              target.item.id,
              value as Omit<CategoryFormValues, "type">,
            )
          : transactionCategoriesApi.create(value as CategoryFormValues);
      return target.item
        ? transfersApi.update(target.item.id, value as TransferFormValues)
        : transfersApi.create(value as TransferFormValues);
    },
    onSuccess: async (saved, variables) => {
      if (variables.target.kind === "account") {
        const updated = saved as Account;
        const previous = variables.target.item;
        const ownershipChanged =
          previous && previous.assignedMemberId !== updated.assignedMemberId;
        const currencyChanged = previous && previous.currency !== updated.currency;
        const openingInvestmentAdded =
          Number((variables.value as AccountFormValues).initialBalance) > 0;
        if (
          previous &&
          !ownershipChanged &&
          !currencyChanged &&
          !openingInvestmentAdded
        ) {
          patchFinanceAccountCache(qc, updated);
          await invalidateFinanceDashboardSummary(qc);
          return;
        }
        await Promise.all([
          qc.invalidateQueries({ queryKey: accountKeys.accounts() }),
          invalidateFinanceDashboardSummary(qc),
          ...(openingInvestmentAdded
            ? [qc.invalidateQueries({ queryKey: accountKeys.transactions() }), qc.invalidateQueries({ queryKey: accountKeys.investments() })]
            : []),
        ]);
        return;
      }
      if (variables.target.kind === "transaction" && variables.target.item?.adSalePayment) {
        await refreshLinkedAdSaleTransaction(qc, variables.target.item.adSalePayment.saleId);
        return;
      }
      if (variables.target.kind === "transaction") {
        onSaved?.({ kind: "transaction" });
        const nextChannelId = (variables.value as InternalTransactionValues)
          .telegramChannelId;
        const previousChannelIds = [
          variables.target.item?.telegramChannel?.id,
          variables.target.item?.purchasedTelegramChannel?.id,
        ];
        const affectedChannelIds = [
          ...new Set([...previousChannelIds, nextChannelId].filter(Boolean)),
        ] as string[];
        await Promise.all([
          qc.invalidateQueries({ queryKey: telegramChannelKeys.lists() }),
          invalidateTelegramChannelCardSummaries(qc, affectedChannelIds),
        ]);
      }
      if (variables.target.kind === "transfer") onSaved?.({ kind: "transfer" });
      if (variables.target.kind === "transaction") {
        await Promise.all([
          qc.invalidateQueries({ queryKey: accountKeys.accounts() }),
          qc.invalidateQueries({ queryKey: accountKeys.transactions() }),
          qc.invalidateQueries({ queryKey: accountKeys.investments() }),
          invalidateFinanceDashboardSummary(qc),
        ]);
      } else if (variables.target.kind === "transfer") {
        await Promise.all([
          qc.invalidateQueries({ queryKey: accountKeys.accounts() }),
          qc.invalidateQueries({ queryKey: accountKeys.transfers() }),
          invalidateFinanceDashboardSummary(qc),
        ]);
      } else {
        await Promise.all([
          qc.invalidateQueries({ queryKey: ["transaction-categories-admin"] }),
          qc.invalidateQueries({ queryKey: accountKeys.transactions() }),
          invalidateFinanceDashboardSummary(qc),
        ]);
        const category = saved as TransactionCategory;
        const categoryKey = ["transaction-categories-admin", "overview"];
        const refreshed = qc.getQueryData<TransactionCategory[]>(categoryKey);
        if (refreshed) onSaved?.({ kind: "category", category, refreshed: refreshed.filter(item => item.type === category.type) });
      }
    },
  });
  const transferKey = useRef<string | null>(null);
  // A different editor session is a different operation: never reuse the key.
  useEffect(() => {
    transferKey.current = null;
  }, [editor]);
  const { submit, pending: saving } = useFinanceEditorSubmit({
    client: qc,
    save: async (target, value) => {
      // One key per new transfer: a resubmit after a lost response reuses it,
      // so the server returns the first result instead of moving money twice.
      if (target.kind !== "transfer" || target.item)
        return save.mutateAsync({ target, value });
      transferKey.current ??= crypto.randomUUID();
      try {
        const saved = await save.mutateAsync({
          target,
          value: { ...(value as object), idempotencyKey: transferKey.current },
        });
        transferKey.current = null;
        return saved;
      } catch (error) {
        // A rejected request created nothing; the next attempt may differ.
        const status = (error as { response?: { status?: number } }).response?.status;
        if (status && status < 500) transferKey.current = null;
        throw error;
      }
    },
    setEditor,
  });
  return { categoryList, allAccounts, transactionMembers, submit, saving };
}
