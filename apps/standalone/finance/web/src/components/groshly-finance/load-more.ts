import type { QueryKey } from "@tanstack/react-query";
import { consumerFinanceInvestmentsApi } from "@consumer-finance/web/lib/api/consumer-finance-investments-api";
import { consumerFinanceLedgerApi } from "@consumer-finance/web/lib/api/consumer-finance-ledger-api";
import { consumerFinanceObligationsApi } from "@consumer-finance/web/lib/api/consumer-finance-obligations-api";
import { groshlySnapshot } from "./snapshot";
import type { GroshlyReadModel } from "./use-read-model";

type Page<T> = { items: T[]; nextCursor: string | null };

function appendPage<T extends { id: string }>(current: Page<T>, page: Page<T>) {
  const ids = new Set(current.items.map(({ id }) => id));
  const items = [...current.items];
  for (const item of page.items) {
    if (ids.has(item.id)) continue;
    ids.add(item.id);
    items.push(item);
  }
  return { items, nextCursor: page.nextCursor };
}

export async function loadMoreGroshly(
  botId: string,
  model: GroshlyReadModel,
  kind: "transactions" | "analytics" | "debts" | "recurring" | "investments",
) {
  const {
    financeData,
    history,
    transferHistory,
    obligations,
    queryClient,
    groshlyReadKey,
    historyKey,
    transferHistoryKey,
    obligationsKey,
  } = model;
  if (!financeData.data?.authenticated) {
    throw new Error("Finance data is unavailable");
  }

  const extendLedger = <T extends { id: string }>(
    key: QueryKey,
    cursor: string,
    page: Page<T>,
  ) => {
    const current = queryClient.getQueryData<Page<T>>(key);
    if (current?.nextCursor === cursor)
      queryClient.setQueryData(key, appendPage(current, page));
  };
  type Obligations = NonNullable<typeof obligations.data>;
  const getObligationPage = {
    debts: (cursor: string) =>
      consumerFinanceObligationsApi.debts(botId, { cursor, limit: 50 }),
    regularPayments: (cursor: string) =>
      consumerFinanceObligationsApi.regularPayments(botId, {
        cursor,
        limit: 50,
        excludeCanceled: "true",
      }),
    investments: (cursor: string) =>
      consumerFinanceInvestmentsApi.list(botId, { cursor, limit: 50 }),
  };
  const extendObligations = async (key: keyof typeof getObligationPage) => {
    const cursor = obligations.data?.[key].nextCursor;
    if (!cursor) return;
    const page = await getObligationPage[key](cursor);
    const current = queryClient.getQueryData<Obligations>(obligationsKey);
    const existing: Page<{ id: string }> | undefined = current?.[key];
    if (existing?.nextCursor === cursor) {
      queryClient.setQueryData(obligationsKey, {
        ...current,
        [key]: appendPage(existing, page),
      });
    }
  };

  if (kind === "transactions") {
    const transactionCursor = history.data?.nextCursor;
    const transferCursor = transferHistory.data?.nextCursor;
    const [transactions, transfers] = await Promise.all([
      transactionCursor
        ? consumerFinanceLedgerApi.transactions(botId, {
            cursor: transactionCursor,
            limit: 25,
          })
        : undefined,
      transferCursor
        ? consumerFinanceLedgerApi.transfers(botId, {
            cursor: transferCursor,
            limit: 25,
          })
        : undefined,
    ]);
    if (transactions && transactionCursor)
      extendLedger(historyKey, transactionCursor, transactions);
    if (transfers && transferCursor)
      extendLedger(transferHistoryKey, transferCursor, transfers);
  } else if (kind === "analytics") {
    const firstCursor = history.data?.nextCursor;
    let cursor = firstCursor;
    const items: NonNullable<typeof history.data>["items"] = [];
    const remaining = 1000 - (history.data?.items.length ?? 0);
    while (cursor && items.length < remaining) {
      const page = await consumerFinanceLedgerApi.transactions(botId, {
        cursor,
        limit: 100,
      });
      items.push(...page.items);
      if (!page.items.length || page.nextCursor === cursor) {
        cursor = null;
        break;
      }
      cursor = page.nextCursor;
    }
    if (firstCursor && remaining > 0)
      extendLedger(historyKey, firstCursor, {
        items,
        nextCursor: cursor ?? null,
      });
  } else {
    if (!obligations.data) throw new Error("Obligations are still loading");
    await extendObligations(kind === "recurring" ? "regularPayments" : kind);
  }

  const currentFinance =
    queryClient.getQueryData<typeof financeData.data>(groshlyReadKey) ??
    financeData.data;
  if (!currentFinance.authenticated)
    throw new Error("Finance data is unavailable");
  return groshlySnapshot({
    ...currentFinance,
    transactions: queryClient.getQueryData<typeof history.data>(historyKey) ?? {
      items: [],
      nextCursor: null,
    },
    transfers:
      queryClient.getQueryData<typeof transferHistory.data>(transferHistoryKey),
    obligations: queryClient.getQueryData<Obligations>(obligationsKey),
  });
}
