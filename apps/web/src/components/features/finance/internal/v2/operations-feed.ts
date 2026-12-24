import { useQuery } from "@tanstack/react-query";
import { transactionsApi, transfersApi, type Transaction, type TransactionType, type Transfer } from "@/lib/api";
import { financeOverviewQuery } from "@/lib/features/finance/finance-overview-query";
import { accountKeys } from "@/lib/query-keys";

export type OperationFilters = {
  show: "all" | TransactionType | "transfer";
  search: string;
  accountId: string;
  categoryId: string;
  from: string;
  to: string;
};

export const NO_FILTERS: OperationFilters = { show: "all", search: "", accountId: "", categoryId: "", from: "", to: "" };

type Loaded<T> = { items: T[]; more: boolean };
export type Operation =
  | { kind: "transaction"; item: Transaction }
  | { kind: "transfer"; item: Transfer };

/**
 * One date-ordered list from two paginated ones. While a list has more pages,
 * nothing older than its last loaded row is shown: an unloaded row could belong there.
 */
export function mergeOperations(transactions?: Loaded<Transaction>, transfers?: Loaded<Transfer>): Operation[] {
  const cutoff = Math.max(
    ...[transactions, transfers].map((list) => (list?.more ? Date.parse(list.items.at(-1)?.date ?? "") : -Infinity)),
  );
  return [
    ...(transactions?.items ?? []).map((item) => ({ kind: "transaction" as const, item })),
    ...(transfers?.items ?? []).map((item) => ({ kind: "transfer" as const, item })),
  ]
    .filter((operation) => Date.parse(operation.item.date) >= cutoff)
    .sort((a, b) => Date.parse(b.item.date) - Date.parse(a.item.date));
}

const matches = (transfer: Transfer, search: string) =>
  [transfer.description, transfer.fromAccount?.name, transfer.toAccount?.name].join(" ").toLowerCase().includes(search.toLowerCase());

/** Concatenates pages 1..`pages`, stopping at the last one. */
export async function loadPages<T>(pages: number, load: (page: number) => Promise<{ items: T[]; pagination: { hasNextPage: boolean } }>): Promise<Loaded<T>> {
  const items: T[] = [];
  let more = false;
  for (let page = 1; page <= pages; page += 1) {
    const result = await load(page);
    items.push(...result.items);
    more = result.pagination.hasNextPage;
    if (!more) break;
  }
  return { items, more };
}

/** Keys stay under the classic `transactions`/`transfers` prefixes, so the same saves refresh both designs. */
export function useOperationsFeed(filters: OperationFilters, pages: number, displayCurrency?: string) {
  const { show, search, accountId, categoryId } = filters;
  const period = financeOverviewQuery(filters, { pageSize: 30 });
  // Transfers have no category, so a category filter leaves them out.
  const withTransfers = show === "transfer" || (show === "all" && !categoryId);
  const withTransactions = show !== "transfer";
  const transactionQuery = {
    ...period,
    ...(show === "income" || show === "expense" ? { type: show } : {}),
    ...(search ? { search } : {}),
    ...(accountId ? { accountId } : {}),
    ...(categoryId ? { categoryId } : {}),
  };
  const transferQuery = { ...period, ...(accountId ? { accountId } : {}) };
  const transactions = useQuery({
    queryKey: [...accountKeys.transactions(), "v2-feed", transactionQuery, pages, displayCurrency],
    queryFn: () => loadPages(pages, (page) => transactionsApi.listPage({ ...transactionQuery, page, displayCurrency })),
    enabled: Boolean(displayCurrency) && withTransactions,
    placeholderData: (previous, query) => (query?.queryKey.at(-1) === displayCurrency ? previous : undefined),
  });
  // The transfers API has no text search: a search reads every page and matches here.
  const transferPages = search ? Infinity : pages;
  const transfers = useQuery({
    queryKey: [...accountKeys.transfers(), "v2-feed", transferQuery, String(transferPages), displayCurrency],
    queryFn: () => loadPages(transferPages, (page) => transfersApi.listPage({ ...transferQuery, page, pageSize: search ? 100 : 30, displayCurrency })),
    enabled: Boolean(displayCurrency) && withTransfers,
    placeholderData: (previous, query) => (query?.queryKey.at(-1) === displayCurrency ? previous : undefined),
  });
  const found = search && transfers.data
    ? { ...transfers.data, items: transfers.data.items.filter((item) => matches(item, search)) }
    : transfers.data;
  const lists = [withTransactions ? transactions : null, withTransfers ? transfers : null].filter((list) => list !== null);
  return {
    operations: mergeOperations(withTransactions ? transactions.data : undefined, withTransfers ? found : undefined),
    loading: lists.some((list) => list.isLoading || list.isPlaceholderData),
    error: lists.some((list) => list.error),
    more: lists.some((list) => list.data?.more),
  };
}
