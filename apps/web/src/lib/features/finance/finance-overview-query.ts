import type { TransactionQuery, TransferQuery } from "./finance-api";
import type { PaginationParams } from "../../api-types";
import { useQuery } from "@tanstack/react-query";
import { transactionsApi } from "@/lib/api";
import { accountKeys } from "@/lib/query-keys";

export const FINANCE_OVERVIEW_PAGE_SIZE = 10;

export function useFinanceTransactionPage(
  filters: TransactionQuery & PaginationParams,
  displayCurrency?: string,
) {
  return useQuery({
    queryKey: accountKeys.transactionPage(filters, displayCurrency),
    queryFn: () => transactionsApi.listPage({ ...filters, displayCurrency }),
    enabled: Boolean(displayCurrency),
    placeholderData: (previous, query) =>
      query?.queryKey.at(-1) === displayCurrency ? previous : undefined,
  });
}

export function financeOverviewQuery(period: { from: string; to: string }, pagination: PaginationParams = {}): (TransactionQuery | TransferQuery) & PaginationParams {
  return {
    ...(period.from ? { dateFrom: period.from } : {}),
    ...(period.to ? { dateTo: period.to } : {}),
    sort: "date_desc",
    page: pagination.page ?? 1,
    pageSize: pagination.pageSize ?? FINANCE_OVERVIEW_PAGE_SIZE,
  };
}
