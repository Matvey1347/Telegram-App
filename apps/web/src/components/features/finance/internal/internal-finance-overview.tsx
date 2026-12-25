"use client";

import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { Money } from "./v2/money";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { useCreateRequest } from "@/hooks/use-create-request";
import { useAuth } from "@/hooks/use-auth";
import { refreshLinkedAdSaleTransaction } from "./linked-ad-sale-transaction";
import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Archive, ArchiveRestore, Plus } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import {
  accountKeys,
  currencyKeys,
  telegramChannelKeys,
} from "@/lib/query-keys";
import { invalidateTelegramChannelCardSummaries } from "@/lib/features/telegram/telegram-query-invalidation";
import { financeOverviewQuery, useFinanceTransactionPage } from "@/lib/features/finance/finance-overview-query";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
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
import {
  Button,
  Card,
  ConfirmDeleteModal,
  DateRangeInput,
  EmptyState,
  ErrorState,
  PageHeader,
} from "@/components/ui/primitives";
import { clientPage, FinancePagination } from "./finance-pagination";
import { useFinanceEditorSubmit } from "./use-finance-editor-submit";
import { patchFinanceAccountCache } from "@/lib/features/finance/account-cache";
import { invalidateFinanceDashboardSummary } from "@/lib/features/finance/finance-dashboard-cache";
import { FinanceActionMenu } from "./finance-action-menu";
import { FinanceAccountTotal } from "./finance-account-total";
import { AccountPreview } from "./finance-format";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import type {
  AccountFormValues,
  CategoryFormValues,
  TransferFormValues,
} from "./finance-overview-modals";
import type { InternalTransactionValues } from "./transaction-modal";
import {
  AccountCardsSkeleton,
  CategoryCardsSkeleton,
  TransactionRowsSkeleton,
  TransferRowsSkeleton,
} from "./finance-overview-skeletons";
import {
  FinanceTransactionRow,
  FinanceTransferRow,
} from "./finance-overview-list-rows";
import {
  financePageForItem,
  type FinancePageState,
} from "./finance-overview-pagination";
import {
  groupAccountsByOwner,
  type AccountScope,
} from "./account-groups";
import {
  FinanceOverviewEditors,
  type FinanceEditor,
} from "./finance-overview-editors";
import { FinanceTransactionFilterToolbar } from "./finance-transaction-filter-toolbar";
import {
  useFinanceTransactionFilters,
  useResponsiveFinanceListPages,
} from "./use-finance-transaction-filters";

type PageState = FinancePageState;

function useFinanceOverview(v2: boolean) {
  const qc = useQueryClient();
  const { workspace } = useAuth();
  const displayCurrency = useFinanceDisplay().currency ?? workspace?.primaryCurrency;
  const timezone = workspace?.timezone;
  const [period, setPeriod] = useState({ from: "", to: "" });
  const [categoryType, setCategoryType] = useState<TransactionType>("expense");
  const [editor, setEditor] = useState<FinanceEditor>(null);
  useCreateRequest(["finance", "expense", "income", "transfer"], (kind) => {
    if (kind === "finance" && v2) setEditor({ kind: "money" });
    else setEditor(kind === "transfer" ? { kind } : { kind: "transaction", type: kind === "income" ? "income" : "expense" });
  });
  const [deleting, setDeleting] = useState<Exclude<FinanceEditor, null> | null>(null);
  const [accountScope, setAccountScope] = useState<AccountScope>(v2 ? "all" : "mine");
  const [accountPage, setAccountPage] = useState<PageState>({
    page: 1,
    pageSize: v2 ? 100 : 10,
  });
  const [transactionPage, setTransactionPage] = useState<PageState>({
    page: 1,
    pageSize: 10,
  });
  const [categoryPage, setCategoryPage] = useState<PageState>({
    page: 1,
    pageSize: 12,
  });
  const [transferPage, setTransferPage] = useState<PageState>({
    page: 1,
    pageSize: 10,
  });
  const [accountFilterFocused, setAccountFilterFocused] = useState(false);
  useResponsiveFinanceListPages(setTransactionPage, setTransferPage);
  const transactionFilters = useFinanceTransactionFilters(
    period,
    transactionPage,
    setTransactionPage,
  );
  const transferQuery = useMemo(
    () => financeOverviewQuery(period, transferPage),
    [period, transferPage],
  );
  const accountQuery = useMemo(
    () => ({ ...accountPage, scope: accountScope }),
    [accountPage, accountScope],
  );
  const accounts = useQuery({
    queryKey: accountKeys.accountPage(accountQuery, displayCurrency),
    queryFn: () => accountsApi.listPage({ ...accountQuery, displayCurrency }),
    enabled: Boolean(displayCurrency),
    placeholderData: (previous, query) =>
      query?.queryKey.at(-1) === displayCurrency ? previous : undefined,
  });
  const settings = useQuery({
    queryKey: currencyKeys.settings(),
    queryFn: currenciesApi.getSettings,
    enabled: editor?.kind === "account",
  });
  const transactions = useFinanceTransactionPage(transactionFilters.query, displayCurrency);
  const transfers = useQuery({
    queryKey: accountKeys.transferPage(transferQuery, displayCurrency),
    queryFn: () => transfersApi.listPage({ ...transferQuery, displayCurrency }),
    enabled: Boolean(displayCurrency),
    placeholderData: (previous, query) =>
      query?.queryKey.at(-1) === displayCurrency ? previous : undefined,
  });
  const categoryList = useQuery({
    queryKey: ["transaction-categories-admin", "overview"],
    queryFn: transactionCategoriesApi.listAll,
  });
  const categories = categoryList.data;
  const currentCategories = {
    data: categories?.filter((category) => category.type === categoryType),
    isLoading: categoryList.isLoading,
    isPlaceholderData: categoryList.isPlaceholderData,
    error: categoryList.error,
    isFetching: categoryList.isFetching,
  };
  const pagedCategories =
    currentCategories.data?.slice(
      (categoryPage.page - 1) * categoryPage.pageSize,
      categoryPage.page * categoryPage.pageSize,
    ) ?? [];
  const allAccounts = useQuery({
    queryKey: [...accountKeys.accounts(), "select"],
    queryFn: accountsApi.list,
    // The full catalog is only needed for filters and account-bearing editors.
    // Avoid loading it as part of the initial Overview screen.
    enabled:
      accountFilterFocused ||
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
        setTransactionPage((value) => ({ ...value, page: 1 }));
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
      if (variables.target.kind === "transfer")
        setTransferPage((value) => ({ ...value, page: 1 }));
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
        const categoryKey = ["transaction-categories-admin", category.type];
        const refreshed = qc.getQueryData<TransactionCategory[]>(categoryKey);
        if (refreshed) {
          setCategoryType(category.type);
          setCategoryPage((current) => ({
            ...current,
            page: financePageForItem(
              refreshed.map((item) => item.id),
              category.id,
              current.pageSize,
            ),
          }));
        }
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
  const accountGroups = useMemo(
    () => groupAccountsByOwner(accounts.data?.items ?? []),
    [accounts.data?.items],
  );

  return {
    accounts, accountScope, setAccountScope, accountPage, setAccountPage, accountGroups, archiveAccount, restoreAccount,
    transactions, transactionPage, setTransactionPage, transactionFilters, setAccountFilterFocused, allAccounts,
    transfers, transferPage, setTransferPage, categories, currentCategories, pagedCategories, categoryPage,
    setCategoryPage, categoryType, setCategoryType, period, setPeriod, setEditor, setDeleting, timezone,
    settings, editor, deleting, remove, transactionMembers, saving, submit, displayCurrency,
  };
}

export type FinanceOverview = ReturnType<typeof useFinanceOverview>;

export type SaleWindowProps = { saleId: string; onClose: () => void; fallback: ReactNode };
/** `saleWindow` comes from the host page, so Finance does not depend on Sales; it shows `fallback` for a deal that cannot be opened. */
export type InternalFinanceOverviewProps = { saleWindow?: ComponentType<SaleWindowProps> };

export function InternalFinanceOverview({ saleWindow }: InternalFinanceOverviewProps) {
  const v2 = useIsV2();
  const model = useFinanceOverview(v2);
  const { editor, timezone, saving, categoryType, settings, allAccounts, accounts, categories, transactionMembers,
    setEditor, submit, deleting, setDeleting, remove } = model;
  return (
    <>
      {v2 ? <Money model={model} saleWindow={saleWindow} /> : <ClassicOverview model={model} />}
      <FinanceOverviewEditors
        v2={v2}
        editor={editor}
        timezone={timezone}
        saving={saving}
        categoryType={categoryType}
        currencies={settings.data?.supportedCurrencies ?? ["USD"]}
        accounts={allAccounts.data ?? accounts.data?.items ?? []}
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
}

function ClassicOverview({ model }: { model: FinanceOverview }) {
  const {
    accounts, accountScope, setAccountScope, accountPage, setAccountPage, accountGroups, archiveAccount, restoreAccount,
    transactions, transactionPage, setTransactionPage, transactionFilters, setAccountFilterFocused, allAccounts,
    transfers, transferPage, setTransferPage, categories, currentCategories, pagedCategories, categoryPage,
    setCategoryPage, categoryType, setCategoryType, period, setPeriod, setEditor, setDeleting, timezone,
  } = model;
  return (
    <>
      <PageHeader
        title="Finance"
        subtitle="Manage accounts, transactions, categories and transfers in one place"
      />
      <Card className="mb-5">
        <div className="max-w-md">
          <DateRangeInput
            from={period.from}
            to={period.to}
            onChange={(value) => {
              setPeriod(value);
              setTransactionPage((state) => ({ ...state, page: 1 }));
              setTransferPage((state) => ({ ...state, page: 1 }));
            }}
          />
        </div>
      </Card>
      <div className="space-y-6">
        <Section
          id="accounts"
          title="Accounts"
          hint={
            accountScope === "archived"
              ? "Archived accounts keep their full financial history"
              : "Account balances and their equivalents"
          }
          create={
            accountScope === "archived"
              ? undefined
              : () => setEditor({ kind: "account" })
          }
          summary={<FinanceAccountTotal scope={accountScope} />}
          query={accounts}
          skeleton={
            <AccountCardsSkeleton count={accounts.data?.items.length || 4} />
          }
          footer={
            accounts.data ? (
              <FinancePagination
                data={accounts.data.pagination}
                state={accountPage}
                setState={setAccountPage}
                loading={accounts.isFetching}
              />
            ) : null
          }
          toolbar={
            <div
              className="mb-3 flex w-full overflow-x-auto rounded-lg border border-neutral-800 bg-neutral-950 p-1 sm:w-fit"
              role="tablist"
              aria-label="Account scope"
            >
              {(
                [
                  ["mine", "My accounts"],
                  ["system", "System"],
                  ["all", "All accounts"],
                  ["archived", "Archived"],
                ] as Array<[AccountScope, string]>
              ).map(([scope, label]) => (
                <button
                  key={scope}
                  type="button"
                  role="tab"
                  aria-selected={accountScope === scope}
                  onClick={() => {
                    setAccountScope(scope);
                    setAccountPage((state) => ({ ...state, page: 1 }));
                  }}
                  className={`min-h-9 shrink-0 rounded-md px-3 text-sm font-medium transition ${accountScope === scope ? "bg-blue-600 text-white" : "text-neutral-400 hover:bg-neutral-800 hover:text-white"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          }
        >
          <div className="space-y-5">
            {accountGroups.map((group) => (
              <div key={group.key}>
                <div className="mb-2 flex items-center gap-2 text-sm font-medium text-neutral-300">
                  {group.member ? (
                    <IconAvatar
                      icon={group.member.avatarPresentation}
                      label={group.member.user.name}
                      size="xs"
                    />
                  ) : null}
                  <span>{group.label}</span>
                  <span className="text-xs font-normal text-neutral-500">
                    {group.accounts.length}
                  </span>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {group.accounts.map((account) => {
                    const archived = !account.isActive;
                    return (
                      <Card key={account.id} className="!p-4">
                        <div className="flex items-start justify-between gap-2">
                          <AccountPreview account={account} />
                          <FinanceActionMenu
                            label={account.name}
                            onEdit={() =>
                              setEditor({ kind: "account", item: account })
                            }
                            onDelete={() => {
                              if (archived) restoreAccount.mutate(account.id);
                              else archiveAccount.mutate(account.id);
                            }}
                            destructiveActionLabel={
                              archived ? "Restore" : "Archive"
                            }
                            destructiveActionIcon={
                              archived ? ArchiveRestore : Archive
                            }
                            destructive={false}
                          />
                        </div>
                        <div className="mt-4 text-xl font-semibold">
                          <DisplayMoneyAmount compact={false} money={account.displayBalance ?? {
                            amount: String(account.balance ?? account.calculatedBalance ?? 0),
                            currency: account.currency,
                          }} />
                        </div>
                        <div className="mt-1 text-xs text-neutral-500">
                          {account.transactionStats?.count ?? 0} transactions
                        </div>
                      </Card>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          {!accounts.data?.items.length && (
            <EmptyState text="No accounts yet" />
          )}
        </Section>
        <Section
          id="transactions"
          title="Transactions"
          hint="Filter and sort by cash movement date. Linked ad sales show advertising revenue dates separately."
          create={() => setEditor({ kind: "transaction" })}
          query={transactions}
          skeleton={
            <TransactionRowsSkeleton
              count={
                transactions.data?.items.length || transactionPage.pageSize
              }
            />
          }
          footer={
            transactions.data ? (
              <FinancePagination
                data={transactions.data.pagination}
                state={transactionPage}
                setState={setTransactionPage}
                loading={transactions.isFetching}
              />
            ) : null
          }
          toolbar={<FinanceTransactionFilterToolbar accounts={allAccounts.data ?? accounts.data?.items ?? []} categories={categories ?? []} search={transactionFilters.search} accountId={transactionFilters.accountId} categoryId={transactionFilters.categoryId} onSearchChange={transactionFilters.setSearch} onAccountChange={transactionFilters.setAccountId} onAccountFocus={() => setAccountFilterFocused(true)} onCategoryChange={transactionFilters.setCategoryId} />}
        >
          <div className="overflow-hidden rounded-xl border border-neutral-800">
            {transactions.data?.items.map((t) => (
              <FinanceTransactionRow
                key={t.id}
                transaction={t}
                timezone={timezone}
                onEdit={() => setEditor({ kind: "transaction", item: t })}
                onDelete={() => setDeleting({ kind: "transaction", item: t })}
              />
            ))}
          </div>
          {!transactions.data?.items.length && (
            <EmptyState text="No transactions" />
          )}
        </Section>
        <Section
          id="categories"
          title="Categories"
          hint="Create and edit here"
          create={() => setEditor({ kind: "category" })}
          query={currentCategories}
          skeleton={<CategoryCardsSkeleton count={categoryPage.pageSize} />}
          toolbar={
            <div className="mb-3 flex gap-2">
              {(["expense", "income"] as const).map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => {
                    setCategoryType(type);
                    setCategoryPage((state) => ({ ...state, page: 1 }));
                  }}
                  className={`rounded-full px-3 py-1.5 text-sm font-medium ${categoryType === type ? "bg-neutral-800 text-white" : "text-neutral-500"}`}
                >
                  {type === "expense" ? "Expenses" : "Income"}
                </button>
              ))}
            </div>
          }
          footer={
            <FinancePagination
              data={clientPage(
                currentCategories.data?.length ?? 0,
                categoryPage,
              )}
              state={categoryPage}
              setState={setCategoryPage}
              loading={currentCategories.isFetching}
            />
          }
        >
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {pagedCategories.map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2.5"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <IconAvatar icon={c.iconPresentation} label={c.name} />
                  <span className="truncate text-sm font-medium text-white">
                    {c.name}
                  </span>
                </div>
                <FinanceActionMenu
                  label={c.name}
                  onEdit={() => setEditor({ kind: "category", item: c })}
                  onDelete={
                    c.isSystem
                      ? undefined
                      : () => setDeleting({ kind: "category", item: c })
                  }
                />
              </div>
            ))}
          </div>
        </Section>
        <Section
          id="transfers"
          title="Transfers"
          hint="Browse all transfers page by page"
          create={() => setEditor({ kind: "transfer" })}
          query={transfers}
          skeleton={
            <TransferRowsSkeleton
              count={transfers.data?.items.length || transferPage.pageSize}
            />
          }
          footer={
            transfers.data ? (
              <FinancePagination
                data={transfers.data.pagination}
                state={transferPage}
                setState={setTransferPage}
                loading={transfers.isFetching}
              />
            ) : null
          }
        >
          <div className="grid gap-2">
            {transfers.data?.items.map((t) => (
              <FinanceTransferRow
                key={t.id}
                transfer={t}
                onEdit={() => setEditor({ kind: "transfer", item: t })}
                onDelete={() => setDeleting({ kind: "transfer", item: t })}
              />
            ))}
          </div>
        </Section>
      </div>
    </>
  );
}

function Section({
  id,
  title,
  hint,
  create,
  query,
  skeleton,
  summary,
  toolbar,
  footer,
  children,
}: {
  id: string;
  title: string;
  hint: string;
  create?: () => void;
  query: { isLoading: boolean; isPlaceholderData: boolean; error: unknown };
  skeleton: ReactNode;
  summary?: ReactNode;
  toolbar?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const loading = query.isLoading || query.isPlaceholderData;
  return (
    <section id={id} aria-busy={loading} className="scroll-mt-6">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-white">{title}</h2>
          <p className="mt-0.5 text-sm leading-5 text-neutral-500">{hint}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-start justify-end gap-2">
          {summary}
          {create ? (
            <Button
              variant="primary"
              onClick={create}
              className="shrink-0 px-3 sm:px-4"
            >
              <Plus size={16} /> <span className="hidden sm:inline">Create</span>
            </Button>
          ) : null}
        </div>
      </div>
      {toolbar}
      {query.error ? (
        <ErrorState text={`Failed to load ${title.toLowerCase()}`} />
      ) : loading ? (
        skeleton
      ) : (
        children
      )}
      {footer}
    </section>
  );
}
