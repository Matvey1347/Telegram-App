"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useAuth } from "@/hooks/use-auth";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import {
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Archive, ArchiveRestore, Plus } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { accountKeys } from "@/lib/query-keys";
import { financeOverviewQuery, useFinanceTransactionPage } from "@/lib/features/finance/finance-overview-query";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import {
  accountsApi,
  transfersApi,
  type TransactionCategory,
  type TransactionType,
} from "@/lib/api";
import {
  Button,
  Card,
  DateRangeInput,
  EmptyState,
  ErrorState,
  PageHeader,
} from "@/components/ui/primitives";
import { Pagination } from "@/components/ui/pagination";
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
import { useFinanceEditors } from "./use-finance-editors";
import { MoneyV2 } from "./v2/money-v2";
import { FinanceTransactionFilterToolbar } from "./finance-transaction-filter-toolbar";
import {
  useFinanceTransactionFilters,
  useResponsiveFinanceListPages,
} from "./use-finance-transaction-filters";

type PageState = FinancePageState;

export function InternalFinanceOverview() {
  return useIsV2() ? <MoneyV2 /> : <ClassicFinanceOverview />;
}

function ClassicFinanceOverview() {
  const qc = useQueryClient();
  const { workspace } = useAuth();
  const displayCurrency = useFinanceDisplay().currency ?? workspace?.primaryCurrency;
  const timezone = workspace?.timezone;
  const [period, setPeriod] = useState({ from: "", to: "" });
  const [categoryType, setCategoryType] = useState<TransactionType>("expense");
  const [accountScope, setAccountScope] = useState<AccountScope>("mine");
  const [accountPage, setAccountPage] = useState<PageState>({
    page: 1,
    pageSize: 10,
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
  const transactions = useFinanceTransactionPage(transactionFilters.query, displayCurrency);
  const transfers = useQuery({
    queryKey: accountKeys.transferPage(transferQuery, displayCurrency),
    queryFn: () => transfersApi.listPage({ ...transferQuery, displayCurrency }),
    enabled: Boolean(displayCurrency),
    placeholderData: (previous, query) =>
      query?.queryKey.at(-1) === displayCurrency ? previous : undefined,
  });
  const { dialogs, setEditor, setDeleting, archiveAccount, restoreAccount, categoryList, allAccounts } = useFinanceEditors({
    categoryType,
    accountsNeeded: accountFilterFocused,
    fallbackAccounts: accounts.data?.items,
    timezone,
    onSaved: (target, saved) => {
      if (target.kind === "transaction") setTransactionPage((value) => ({ ...value, page: 1 }));
      if (target.kind === "transfer") setTransferPage((value) => ({ ...value, page: 1 }));
      if (target.kind !== "category") return;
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
  const accountGroups = useMemo(
    () => groupAccountsByOwner(accounts.data?.items ?? []),
    [accounts.data?.items],
  );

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
      {dialogs}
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

type PageMeta = {
  totalItems: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
};

function clientPage(totalItems: number, state: PageState): PageMeta {
  const totalPages = Math.max(1, Math.ceil(totalItems / state.pageSize));
  return {
    totalItems,
    totalPages,
    hasNextPage: state.page < totalPages,
    hasPreviousPage: state.page > 1,
  };
}

function FinancePagination({
  data,
  state,
  setState,
  loading,
}: {
  data: PageMeta;
  state: PageState;
  setState: (update: (value: PageState) => PageState) => void;
  loading: boolean;
}) {
  return (
    <Pagination
      page={state.page}
      pageSize={state.pageSize}
      totalItems={data.totalItems}
      totalPages={data.totalPages}
      hasNextPage={data.hasNextPage}
      hasPreviousPage={data.hasPreviousPage}
      loading={loading}
      onPageChange={(page) => setState((value) => ({ ...value, page }))}
      onPageSizeChange={(pageSize) => setState(() => ({ page: 1, pageSize }))}
    />
  );
}
