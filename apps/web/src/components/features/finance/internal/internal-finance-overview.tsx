"use client";

import { useMemo, useState, type ComponentType, type ReactNode } from "react";
import { Money } from "./v2/money";
import { categoryName } from "./v2/names";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { useCreateRequest } from "@/hooks/use-create-request";
import { useAuth } from "@/hooks/use-auth";
import { financePermissions } from "./finance-permissions";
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
} from "@/lib/query-keys";
import { financeOverviewQuery, useFinanceTransactionPage } from "@/lib/features/finance/finance-overview-query";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import {
  accountsApi,
  currenciesApi,
  transactionCategoriesApi,
  transactionsApi,
  transfersApi,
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
import { useFinanceEditors } from "./use-finance-editors";
import { invalidateFinanceDashboardSummary } from "@/lib/features/finance/finance-dashboard-cache";
import { FinanceActionMenu } from "./finance-action-menu";
import { FinanceAccountTotal } from "./finance-account-total";
import { AccountPreview } from "./finance-format";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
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
import { useUiText } from "@/i18n/ui-text";

type PageState = FinancePageState;

function useFinanceOverview(v2: boolean) {
  const tx = useUiText();
  const qc = useQueryClient();
  const { workspace } = useAuth();
  const displayCurrency = useFinanceDisplay().currency ?? workspace?.primaryCurrency;
  const timezone = workspace?.timezone;
  const [period, setPeriod] = useState({ from: "", to: "" });
  const [categoryType, setCategoryType] = useState<TransactionType>("expense");
  const [editor, setEditor] = useState<FinanceEditor>(null);
  const can = financePermissions(workspace?.access);
  useCreateRequest(["finance", "expense", "income", "transfer"], (kind) => {
    if (!can.canCreate) return;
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
    () => ({ ...accountPage, scope: accountScope, ratePolicy: v2 ? "refresh" as const : undefined }),
    [accountPage, accountScope, v2],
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
  const { categoryList, allAccounts, transactionMembers, submit, saving } = useFinanceEditors(editor, setEditor, {
    accountFilterFocused,
    onSaved: (saved) => {
      if (saved.kind === "transaction") setTransactionPage((value) => ({ ...value, page: 1 }));
      else if (saved.kind === "transfer") setTransferPage((value) => ({ ...value, page: 1 }));
      else {
        setCategoryType(saved.category.type);
        setCategoryPage((current) => ({
          ...current,
          page: financePageForItem(saved.refreshed.map((item) => item.id), saved.category.id, current.pageSize),
        }));
      }
    },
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
    () => groupAccountsByOwner(accounts.data?.items ?? [], tx("Unassigned")),
    [accounts.data?.items, tx],
  );

  return {
    accounts, accountScope, setAccountScope, accountPage, setAccountPage, accountGroups, archiveAccount, restoreAccount,
    transactions, transactionPage, setTransactionPage, transactionFilters, setAccountFilterFocused, allAccounts,
    transfers, transferPage, setTransferPage, categories, currentCategories, pagedCategories, categoryPage,
    setCategoryPage, categoryType, setCategoryType, period, setPeriod, setEditor, setDeleting, timezone,
    settings, editor, deleting, remove, transactionMembers, saving, submit, displayCurrency, can,
  };
}

export type FinanceOverview = ReturnType<typeof useFinanceOverview>;

export type SaleWindowProps = { saleId: string; onClose: () => void; fallback: ReactNode };
/** `saleWindow` comes from the host page, so Finance does not depend on Sales; it shows `fallback` for a deal that cannot be opened. */
export type InternalFinanceOverviewProps = { saleWindow?: ComponentType<SaleWindowProps> };

export function InternalFinanceOverview({ saleWindow }: InternalFinanceOverviewProps) {
  const tx = useUiText();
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
        retryAccounts={allAccounts.isError && !allAccounts.isFetching ? () => void allAccounts.refetch() : undefined}
        accountsReady={allAccounts.isSuccess && !allAccounts.isFetching}
        accounts={allAccounts.data ?? accounts.data?.items ?? []}
        categories={categories}
        members={transactionMembers.data ?? []}
        onClose={() => setEditor(null)}
        onSubmit={submit}
      />
      <ConfirmDeleteModal
        open={!!deleting}
        entityName={
          deleting?.item && "name" in deleting.item
            ? String(deleting.item.name)
            : tx(deleting?.kind ?? "")
        }
        onClose={() => setDeleting(null)}
        onConfirm={() => (deleting ? remove.mutateAsync(deleting) : undefined)}
      />
    </>
  );
}

function ClassicOverview({ model }: { model: FinanceOverview }) {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  const categoryLabel = (category: TransactionCategory) => i18n ? categoryName(category, i18n.t) : category.name;
  const {
    accounts, accountScope, setAccountScope, accountPage, setAccountPage, accountGroups, archiveAccount, restoreAccount,
    transactions, transactionPage, setTransactionPage, transactionFilters, setAccountFilterFocused, allAccounts,
    transfers, transferPage, setTransferPage, categories, currentCategories, pagedCategories, categoryPage,
    setCategoryPage, categoryType, setCategoryType, period, setPeriod, setEditor, setDeleting, timezone, can,
  } = model;
  return (
    <>
      <PageHeader
        title={tx("Finance")}
        subtitle={tx("Manage accounts, transactions, categories and transfers in one place")}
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
          title={tx("Accounts")}
          hint={
            accountScope === "archived"
              ? tx("Archived accounts keep their full financial history")
              : tx("Account balances and their equivalents")
          }
          create={
            accountScope === "archived" || !can.canCreate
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
              aria-label={tx("Account scope")}
            >
              {(
                [
                  ["mine", tx("My accounts")],
                  ["system", tx("System")],
                  ["all", tx("All accounts")],
                  ["archived", tx("Archived")],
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
                            onEdit={can.canEdit ? () =>
                              setEditor({ kind: "account", item: account }) : undefined
                            }
                            onDelete={can.canEdit ? () => {
                              if (archived) restoreAccount.mutate(account.id);
                              else archiveAccount.mutate(account.id);
                            } : undefined}
                            destructiveActionLabel={
                              archived ? tx("Restore") : tx("Move to archive")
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
                          {tx("{count} transactions", { count: account.transactionStats?.count ?? 0 })}
                        </div>
                      </Card>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          {!accounts.data?.items.length && (
            <EmptyState text={tx("No accounts yet")} />
          )}
        </Section>
        <Section
          id="transactions"
          title={tx("Transactions")}
          hint={tx("Filter and sort by cash movement date. Linked ad sales show advertising revenue dates separately.")}
          create={can.canCreate ? () => setEditor({ kind: "transaction" }) : undefined}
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
                onEdit={can.canEdit ? () => setEditor({ kind: "transaction", item: t }) : undefined}
                onDelete={can.canDelete ? () => setDeleting({ kind: "transaction", item: t }) : undefined}
              />
            ))}
          </div>
          {!transactions.data?.items.length && (
            <EmptyState text={tx("No transactions")} />
          )}
        </Section>
        <Section
          id="categories"
          title={tx("Categories")}
          hint={tx("Create and edit here")}
          create={can.canManageCategories ? () => setEditor({ kind: "category" }) : undefined}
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
                  {type === "expense" ? tx("Expenses") : tx("Income")}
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
                  <IconAvatar icon={c.iconPresentation} label={categoryLabel(c)} />
                  <span className="truncate text-sm font-medium text-white">
                    {categoryLabel(c)}
                  </span>
                </div>
                <FinanceActionMenu
                  label={categoryLabel(c)}
                  onEdit={can.canManageCategories ? () => setEditor({ kind: "category", item: c }) : undefined}
                  onDelete={
                    c.isSystem || !can.canManageCategories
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
          title={tx("Transfers")}
          hint={tx("Browse all transfers page by page")}
          create={can.canCreate ? () => setEditor({ kind: "transfer" }) : undefined}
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
                onEdit={can.canEdit ? () => setEditor({ kind: "transfer", item: t }) : undefined}
                onDelete={can.canDelete ? () => setDeleting({ kind: "transfer", item: t }) : undefined}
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
  const tx = useUiText();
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
              <Plus size={16} /> <span className="hidden sm:inline">{tx("Create")}</span>
            </Button>
          ) : null}
        </div>
      </div>
      {toolbar}
      {query.error ? (
        <ErrorState text={tx("Failed to load {value}", { value: title.toLowerCase() })} />
      ) : loading ? (
        skeleton
      ) : (
        children
      )}
      {footer}
    </section>
  );
}
