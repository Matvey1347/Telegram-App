import { consumerFinanceInvestmentsApi } from "@consumer-finance/web/lib/api/consumer-finance-investments-api";
import {
  recordInvestmentMovement,
  type InvestmentMovement,
} from "@finance-web/components/groshly-investment-movement";
import { groshlySnapshot } from "./snapshot";
import type { GroshlyReadModel } from "./use-read-model";

export function groshlyInvestmentActions(
  botId: string,
  model: GroshlyReadModel,
) {
  const {
    financeData,
    obligations,
    history,
    transferHistory,
    queryClient,
    groshlyReadKey,
    historyKey,
    obligationsKey,
  } = model;

  const closeInvestment = async (input: {
    id: string;
    closedAt: string;
    accountId?: string;
    finalReturn: number;
    note: string;
    idempotencyKey: string;
  }) => {
    if (!financeData.data?.authenticated || !obligations.data) {
      throw new Error("Finance data is unavailable");
    }
    const investment = obligations.data?.investments.items.find(
      (item) => item.id === input.id,
    );
    if (!investment) throw new Error("Investment is unavailable");
    const result = await consumerFinanceInvestmentsApi.close(botId, input.id, {
      closedAt: `${input.closedAt}T12:00:00.000Z`,
      idempotencyKey: input.idempotencyKey,
      ...(input.note.trim() ? { note: input.note.trim() } : {}),
      ...(input.finalReturn > 0 && input.accountId
        ? {
            finalReturn: {
              accountId: input.accountId,
              amount: String(input.finalReturn),
              ...(input.note.trim() ? { note: input.note.trim() } : {}),
            },
          }
        : {}),
    });
    const nextObligations = {
      ...obligations.data!,
      investments: {
        ...obligations.data!.investments,
        items: obligations.data!.investments.items.map((item) =>
          item.id === input.id ? result.investment : item,
        ),
      },
    };
    queryClient.setQueryData(obligationsKey, nextObligations);
    return groshlySnapshot({
      ...financeData.data,
      transactions: history.data ?? { items: [], nextCursor: null },
      transfers: transferHistory.data,
      obligations: nextObligations,
    });
  };
  const saveInvestmentMovement = async (input: InvestmentMovement) => {
    if (!financeData.data?.authenticated || !obligations.data)
      throw new Error("Finance data is unavailable");
    const result = await recordInvestmentMovement(botId, input);
    const nextFinance = result.account
      ? {
          ...financeData.data,
          accounts: financeData.data.accounts.map((account) =>
            account.id === result.account!.id ? result.account! : account,
          ),
        }
      : financeData.data;
    const nextObligations = {
      ...obligations.data,
      investments: {
        ...obligations.data.investments,
        items: obligations.data.investments.items.map((item) =>
          item.id === input.id ? result.investment : item,
        ),
      },
    };
    const nextHistory =
      result.transaction && history.data
        ? {
            ...history.data,
            items: [
              result.transaction,
              ...history.data.items.filter(
                (item) => item.id !== result.transaction!.id,
              ),
            ],
          }
        : history.data;
    queryClient.setQueryData(groshlyReadKey, nextFinance);
    queryClient.setQueryData(obligationsKey, nextObligations);
    if (nextHistory) queryClient.setQueryData(historyKey, nextHistory);
    void Promise.all(
      [groshlyReadKey, obligationsKey, historyKey].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey, refetchType: "active" }),
      ),
    );
    return groshlySnapshot({
      ...nextFinance,
      transactions: nextHistory ?? { items: [], nextCursor: null },
      transfers: transferHistory.data,
      obligations: nextObligations,
    });
  };
  const replaceInvestment = async (
    id: string,
    operation: "edit" | "archive",
    values?: { name: string; emoji: string },
  ) => {
    if (!financeData.data?.authenticated || !obligations.data)
      throw new Error("Finance data is unavailable");
    const existing =
      obligations.data.investments.items.find((item) => item.id === id) ??
      (await consumerFinanceInvestmentsApi.get(botId, id));
    const result =
      operation === "archive"
        ? await consumerFinanceInvestmentsApi.archive(botId, id)
        : await consumerFinanceInvestmentsApi.update(botId, id, {
            name: values!.name,
            customTypeEmoji: values!.emoji,
            description: existing.description,
            type: existing.type,
            customTypeName: existing.customTypeName,
            startedAt: existing.startedAt,
          });
    const next = {
      ...obligations.data,
      investments: {
        ...obligations.data.investments,
        items: obligations.data.investments.items.map((item) =>
          item.id === id ? result : item,
        ),
      },
    };
    queryClient.setQueryData(obligationsKey, next);
    void queryClient.invalidateQueries({
      queryKey: obligationsKey,
      refetchType: "active",
    });
    return groshlySnapshot({
      ...financeData.data,
      transactions: history.data ?? { items: [], nextCursor: null },
      transfers: transferHistory.data,
      obligations: next,
    });
  };
  const openInvestment = async (id: string) => {
    const detail = await consumerFinanceInvestmentsApi.get(botId, id);
    const loadHistory = async <T>(
      first: { items: T[]; nextCursor: string | null },
      load: (
        cursor: string,
      ) => Promise<{ items: T[]; nextCursor: string | null }>,
    ) => {
      const items = [...first.items];
      let cursor = first.nextCursor;
      for (let page = 0; cursor && page < 10; page++) {
        const next = await load(cursor);
        items.push(...next.items);
        cursor = next.nextCursor;
      }
      return { items, partial: Boolean(cursor) };
    };
    const [flows, valuations] = await Promise.all([
      loadHistory(detail.cashFlows, (cursor) =>
        consumerFinanceInvestmentsApi.cashFlows(botId, id, {
          cursor,
          limit: 100,
        }),
      ),
      loadHistory(detail.valuations, (cursor) =>
        consumerFinanceInvestmentsApi.valuations(botId, id, {
          cursor,
          limit: 100,
        }),
      ),
    ]);
    return {
      id: detail.id,
      name: detail.name,
      emoji: detail.customTypeEmoji || "📈",
      currency: detail.currency,
      invested: Number(detail.totalInvested),
      returned: Number(detail.totalReturned),
      value: Number(detail.currentValue),
      status: detail.status.toLowerCase(),
      closedAt: detail.closedAt?.slice(0, 10) || "",
      description: detail.description || "",
      historyPartial: flows.partial || valuations.partial,
      events: [
        ...flows.items.map((event) => ({
          id: event.id,
          date: event.occurredAt.slice(0, 10),
          at: event.occurredAt,
          createdAt: event.createdAt,
          type: event.kind === "CONTRIBUTION" ? "deposit" : "return",
          amount: Number(event.amountInInvestmentCurrency),
          accountId: event.accountId,
        })),
        ...valuations.items
          .filter((event) => !event.correctedByValuationId)
          .map((event) => ({
            id: event.id,
            date: event.valuedAt.slice(0, 10),
            at: event.valuedAt,
            createdAt: event.createdAt,
            type: "valuation",
            amount: Number(event.value),
            accountId: null,
          })),
      ],
    };
  };

  return {
    closeInvestment,
    saveInvestmentMovement,
    replaceInvestment,
    openInvestment,
  };
}
