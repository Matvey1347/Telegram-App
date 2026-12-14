import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { createElement, type PropsWithChildren } from "react";
import { describe, expect, it, vi } from "vitest";
import { transactionsApi } from "@/lib/api";
import { accountKeys } from "@/lib/query-keys";
import { financeOverviewQuery, useFinanceTransactionPage } from "./finance-overview-query";

vi.mock("@/lib/api", () => ({ transactionsApi: { listPage: vi.fn() } }));

describe("financeOverviewQuery", () => {
  it("requests only the ten newest records instead of loading every page", () => {
    expect(financeOverviewQuery({ from: "", to: "" })).toEqual({
      sort: "date_desc",
      page: 1,
      pageSize: 10,
    });
  });

  it("keeps the selected period in the paginated request", () => {
    expect(financeOverviewQuery({ from: "2026-08-01", to: "2026-08-27" })).toMatchObject({
      dateFrom: "2026-08-01",
      dateTo: "2026-08-27",
      pageSize: 10,
    });
  });

  it("uses the independently selected overview page", () => {
    expect(financeOverviewQuery({ from: "", to: "" }, { page: 3, pageSize: 25 })).toMatchObject({
      page: 3,
      pageSize: 25,
    });
  });
});

it("loads a transaction page for the newly selected currency under its own cache key", async () => {
  const queryClient = new QueryClient();
  const filters = { page: 1, pageSize: 10 };
  const listPage = vi.mocked(transactionsApi.listPage);
  const uahPage = {
    items: [],
    pagination: { ...filters, totalItems: 0, totalPages: 0, hasNextPage: false, hasPreviousPage: false },
  };
  listPage.mockResolvedValueOnce(uahPage).mockResolvedValueOnce(uahPage);
  const wrapper = ({ children }: PropsWithChildren) =>
    createElement(QueryClientProvider, { client: queryClient }, children);
  const { rerender, result } = renderHook(
    ({ currency }) => useFinanceTransactionPage(filters, currency),
    { initialProps: { currency: "UAH" }, wrapper },
  );
  await waitFor(() => expect(result.current.isSuccess).toBe(true));

  rerender({ currency: "USD" });
  expect(result.current.data).toBeUndefined();
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(listPage.mock.calls).toEqual([
    [{ ...filters, displayCurrency: "UAH" }],
    [{ ...filters, displayCurrency: "USD" }],
  ]);
  expect(queryClient.getQueryData(accountKeys.transactionPage(filters, "UAH"))).toEqual(uahPage);
  expect(queryClient.getQueryData(accountKeys.transactionPage(filters, "USD"))).toEqual(uahPage);
});
