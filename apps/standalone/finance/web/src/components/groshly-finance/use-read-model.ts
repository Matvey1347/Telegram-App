import { useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { consumerFinanceInsightsApi } from "@consumer-finance/web/lib/api/consumer-finance-insights-api";
import { consumerFinanceInvestmentsApi } from "@consumer-finance/web/lib/api/consumer-finance-investments-api";
import { consumerFinanceLedgerApi } from "@consumer-finance/web/lib/api/consumer-finance-ledger-api";
import { consumerFinanceObligationsApi } from "@consumer-finance/web/lib/api/consumer-finance-obligations-api";
import { consumerFinanceKeys } from "@consumer-finance/web/lib/query/consumer-finance-query-keys";
import type { TelegramMiniAppBootstrap } from "@consumer-finance/web/components/hooks/use-telegram-mini-app-bootstrap";
import { groshlySnapshot } from "./snapshot";

export function groshlyIdentityScope(initData?: string) {
  if (!initData) return "unverified";
  try {
    const user = JSON.parse(
      new URLSearchParams(initData).get("user") ?? "null",
    ) as {
      id?: unknown;
    } | null;
    return typeof user?.id === "number" || typeof user?.id === "string"
      ? `telegram-user:${user.id}`
      : "unverified";
  } catch {
    return "unverified";
  }
}

export function useGroshlyReadModel(
  botId: string,
  bootstrap: Extract<TelegramMiniAppBootstrap, { status: "ready" | "browser" }>,
) {
  const queryClient = useQueryClient();
  const identityScope = groshlyIdentityScope(
    bootstrap.status === "ready" ? bootstrap.initData : undefined,
  );
  const groshlyReadKey = useMemo(
    () =>
      [
        ...consumerFinanceKeys.root(botId),
        "groshly-read-model",
        identityScope,
      ] as const,
    [botId, identityScope],
  );
  const obligationsKey = useMemo(
    () =>
      [
        ...consumerFinanceKeys.root(botId),
        "groshly-obligations",
        identityScope,
      ] as const,
    [botId, identityScope],
  );
  const historyKey = useMemo(
    () =>
      consumerFinanceKeys.transactions(botId, {
        view: "groshly",
        identityScope,
        limit: 50,
      }),
    [botId, identityScope],
  );
  const transferHistoryKey = useMemo(
    () =>
      consumerFinanceKeys.transfers(botId, {
        view: "groshly",
        identityScope,
        limit: 50,
      }),
    [botId, identityScope],
  );
  const financeData = useQuery({
    queryKey: groshlyReadKey,
    queryFn: () =>
      consumerFinanceInsightsApi.startup(
        botId,
        bootstrap.status === "ready" ? bootstrap.initData : undefined,
      ),
    retry: false,
    // Draw a restored snapshot first, then verify it in the background on an
    // app open. That reconciles a transaction created in Telegram, the bot,
    // or another browser without bringing back a blocking loader or polling.
    refetchOnMount: "always",
    refetchOnReconnect: false,
  });
  const verified = financeData.isFetchedAfterMount &&
    !financeData.isError && financeData.data?.authenticated === true;
  const obligations = useQuery({
    queryKey: obligationsKey,
    queryFn: async () => {
      const [debts, regularPayments, investments] = await Promise.all([
        consumerFinanceObligationsApi.debts(botId, { limit: 50 }),
        consumerFinanceObligationsApi.regularPayments(botId, {
          limit: 50,
          excludeCanceled: "true",
        }),
        consumerFinanceInvestmentsApi.list(botId, { limit: 50 }),
      ]);
      return { debts, regularPayments, investments };
    },
    enabled: verified,
    retry: false,
    refetchOnMount: "always",
    refetchOnReconnect: false,
  });
  const history = useQuery({
    queryKey: historyKey,
    queryFn: () => consumerFinanceLedgerApi.transactions(botId, { limit: 50 }),
    enabled: verified,
    retry: false,
    refetchOnMount: "always",
    refetchOnReconnect: false,
  });
  const transferHistory = useQuery({
    queryKey: transferHistoryKey,
    queryFn: () => consumerFinanceLedgerApi.transfers(botId, { limit: 50 }),
    enabled: verified,
    retry: false,
    refetchOnMount: "always",
    refetchOnReconnect: false,
  });
  useEffect(() => {
    if (!verified) return;
    const reconcileAfterExternalChange = () => {
      if (document.visibilityState !== "visible") return;
      void Promise.all([
        queryClient.invalidateQueries({
          queryKey: groshlyReadKey,
          refetchType: "active",
        }),
        queryClient.invalidateQueries({
          queryKey: obligationsKey,
          refetchType: "active",
        }),
        queryClient.invalidateQueries({
          queryKey: historyKey,
          refetchType: "active",
        }),
        queryClient.invalidateQueries({
          queryKey: transferHistoryKey,
          refetchType: "active",
        }),
      ]);
    };
    document.addEventListener("visibilitychange", reconcileAfterExternalChange);
    return () =>
      document.removeEventListener(
        "visibilitychange",
        reconcileAfterExternalChange,
      );
  }, [
    verified,
    groshlyReadKey,
    obligationsKey,
    historyKey,
    transferHistoryKey,
    queryClient,
  ]);
  const snapshot = useMemo(() => {
    if (!financeData.data?.authenticated) return null;
    return {
      ...groshlySnapshot({
        ...financeData.data,
        transactions: history.data ?? { items: [], nextCursor: null },
        transfers: transferHistory.data,
        obligations: obligations.data,
      }),
      loading: {
        history: history.isPending || transferHistory.isPending,
        obligations: obligations.isPending,
      },
      loadErrors: {
        history: history.isError || transferHistory.isError,
        obligations: obligations.isError,
      },
    };
  }, [
    financeData.data,
    history.data,
    history.isPending,
    history.isError,
    transferHistory.data,
    transferHistory.isPending,
    transferHistory.isError,
    obligations.data,
    obligations.isPending,
    obligations.isError,
  ]);
  // Client initData is not an authentication boundary. Persisted finance data
  // may render only after this mount's startup request verifies the Telegram
  // signature/session on the server.
  const refreshSnapshot = async () => {
    // Keep the previous snapshot visible during the request. Invalidating marks
    // it stale immediately, while refetch replaces it only with server truth.
    await queryClient.invalidateQueries({
      queryKey: groshlyReadKey,
      refetchType: "none",
    });
    const [result, historyResult, transferHistoryResult, obligationResult] =
      await Promise.all([
        financeData.refetch({ throwOnError: true }),
        history.refetch({ throwOnError: true }),
        transferHistory.refetch({ throwOnError: true }),
        obligations.refetch({ throwOnError: true }),
      ]);
    if (!result.data?.authenticated) {
      throw new Error("Finance data is unavailable");
    }
    return groshlySnapshot({
      ...result.data,
      transactions: historyResult.data ?? { items: [], nextCursor: null },
      transfers: transferHistoryResult.data,
      obligations: obligationResult.data,
    });
  };

  return {
    verified,
    queryClient,
    identityScope,
    groshlyReadKey,
    obligationsKey,
    historyKey,
    transferHistoryKey,
    financeData,
    obligations,
    history,
    transferHistory,
    snapshot,
    refreshSnapshot,
  };
}

export type GroshlyReadModel = ReturnType<typeof useGroshlyReadModel>;
