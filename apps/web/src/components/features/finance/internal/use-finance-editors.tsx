"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ConfirmDeleteModal } from "@/components/ui/primitives";
import { useCreateRequest } from "@/hooks/use-create-request";
import {
  accountsApi,
  currenciesApi,
  transactionCategoriesApi,
  transactionsApi,
  transfersApi,
  workspaceMembersApi,
  type Account,
  type TransactionCategory,
  type TransactionType,
} from "@/lib/api";
import { patchFinanceAccountCache } from "@/lib/features/finance/account-cache";
import { invalidateFinanceDashboardSummary } from "@/lib/features/finance/finance-dashboard-cache";
import { invalidateTelegramChannelCardSummaries } from "@/lib/features/telegram/telegram-query-invalidation";
import { accountKeys, currencyKeys, telegramChannelKeys } from "@/lib/query-keys";
import { FinanceOverviewEditors, type FinanceEditor } from "./finance-overview-editors";
import type { AccountFormValues, CategoryFormValues, TransferFormValues } from "./finance-overview-modals";
import { refreshLinkedAdSaleTransaction } from "./linked-ad-sale-transaction";
import type { InternalTransactionValues } from "./transaction-modal";
import { useFinanceEditorSubmit } from "./use-finance-editor-submit";

export type FinanceTarget = Exclude<FinanceEditor, null>;

/**
 * Every Finance window and write, shared by the classic and v2 screens: the screens only
 * decide which window to open. Render `dialogs` once.
 */
export function useFinanceEditors({
  categoryType,
  accountsNeeded = false,
  fallbackAccounts,
  timezone,
  onSaved,
}: {
  categoryType: TransactionType;
  /** Load the full account catalog for a filter before any window asks for it. */
  accountsNeeded?: boolean;
  fallbackAccounts?: Account[];
  timezone?: string;
  onSaved?: (target: FinanceTarget, saved: unknown) => void;
}) {
  const qc = useQueryClient();
  const [editor, setEditor] = useState<FinanceEditor>(null);
  useCreateRequest(["expense", "income", "transfer"], (kind) =>
    setEditor(kind === "transfer" ? { kind } : { kind: "transaction", type: kind === "income" ? "income" : "expense" }),
  );
  const [deleting, setDeleting] = useState<FinanceTarget | null>(null);
  const settings = useQuery({
    queryKey: currencyKeys.settings(),
    queryFn: currenciesApi.getSettings,
    enabled: editor?.kind === "account",
  });
  const categoryList = useQuery({
    queryKey: ["transaction-categories-admin", "overview"],
    queryFn: transactionCategoriesApi.listAll,
  });
  const categories = categoryList.data;
  const allAccounts = useQuery({
    queryKey: [...accountKeys.accounts(), "select"],
    queryFn: accountsApi.list,
    // The full catalog is only needed for filters and account-bearing editors.
    // Avoid loading it as part of the initial Overview screen.
    enabled:
      accountsNeeded ||
      (editor?.kind === "transaction" && !editor.item?.adSalePayment) ||
      editor?.kind === "transfer",
  });
  const transactionMembers = useQuery({
    queryKey: ["workspace-members", "select"],
    queryFn: () => workspaceMembersApi.select(),
    enabled: editor?.kind === "transaction" && !editor.item?.adSalePayment,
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
              value as CategoryFormValues,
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
        onSaved?.(variables.target, saved);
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
      if (variables.target.kind === "transfer") onSaved?.(variables.target, saved);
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
        onSaved?.(variables.target, saved);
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
  const remove = useMutation({
    mutationFn: (target: Exclude<FinanceEditor, null>) => {
      if (!target.item) return Promise.resolve();
      if (target.kind === "account") return accountsApi.remove(target.item.id);
      if (target.kind === "transaction")
        return transactionsApi.remove(target.item.id);
      if (target.kind === "category")
        return transactionCategoriesApi.remove(target.item.id);
      return transfersApi.remove(target.item.id);
    },
    onSuccess: async (_, target) => {
      setDeleting(null);
      if (target.kind === "account") {
        await qc.invalidateQueries({ queryKey: accountKeys.accounts() });
      } else if (target.kind === "transaction") {
        await Promise.all([
          qc.invalidateQueries({ queryKey: accountKeys.accounts() }),
          qc.invalidateQueries({ queryKey: accountKeys.transactions() }),
          qc.invalidateQueries({ queryKey: accountKeys.investments() }),
          invalidateFinanceDashboardSummary(qc),
        ]);
      } else if (target.kind === "transfer") {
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
      }
    },
  });
  const restoreAccount = useMutation({
    mutationFn: (accountId: string) =>
      accountsApi.update(accountId, { isActive: true }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: accountKeys.accounts() }),
        invalidateFinanceDashboardSummary(qc),
      ]);
    },
  });
  const archiveAccount = useMutation({
    mutationFn: (accountId: string) =>
      accountsApi.update(accountId, { isActive: false }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: accountKeys.accounts() }),
        invalidateFinanceDashboardSummary(qc),
      ]);
    },
  });
  const dialogs = (
    <>
      <FinanceOverviewEditors
        editor={editor}
        timezone={timezone}
        saving={saving}
        categoryType={categoryType}
        currencies={settings.data?.supportedCurrencies ?? ["USD"]}
        accounts={allAccounts.data ?? fallbackAccounts ?? []}
        categories={categories}
        members={transactionMembers.data ?? []}
        onClose={() => setEditor(null)}
        onSubmit={(target, value) => void submit(target, value)}
      />
      <ConfirmDeleteModal
        open={!!deleting}
        entityName={
          deleting?.item && "name" in deleting.item
            ? String(deleting.item.name)
            : deleting?.kind || ""
        }
        onClose={() => setDeleting(null)}
        onConfirm={() => (deleting ? remove.mutateAsync(deleting) : undefined)}
      />
    </>
  );
  return { dialogs, setEditor, setDeleting, archiveAccount, restoreAccount, categoryList, allAccounts };
}
