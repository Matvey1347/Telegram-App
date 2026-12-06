"use client";

import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CrossPromotionDirectOperationSummary } from "@telegram-system/shared";
import { useDocumentVisibility } from "@/hooks/use-document-visibility";
import { crossPromotionDirectOperationsApi } from "@/lib/features/growth/cross-promotion-direct-operations-api";
import { crossPromotionPlanKeys } from "@/lib/features/growth/cross-promotion-plans-api";
import { withFreshApiReads, type ApiRequestScope } from "@/lib/http/api-client";
import {
  crossPromotionDirectOperationKeys,
  telegramPublicationScheduleKeys,
} from "@/lib/query-keys";
import {
  isCurrentPromotionScope,
  samePromotionScope,
} from "./use-cross-promotion-direct-scope";

const POLL_DELAY_MS = 2500;
const MAX_BACKGROUND_REFRESHES = 48;
const queryOptions = {
  retry: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  staleTime: 0,
} as const;

export function useCrossPromotionDirectHistory(
  open: boolean,
  scope: ApiRequestScope | null,
  selectedId: string | null,
) {
  const client = useQueryClient();
  const workspaceId = scope?.workspaceId ?? "";
  const actorId = scope?.actorId ?? "";
  const visible = useDocumentVisibility();
  const watching = open && visible && Boolean(scope);
  const historyKey = crossPromotionDirectOperationKeys.history(
    workspaceId,
    actorId,
  );
  const history = useQuery({
    ...queryOptions,
    queryKey: historyKey,
    queryFn: ({ signal }) =>
      crossPromotionDirectOperationsApi.history(scope!, signal),
    enabled: watching,
  });
  const operationId = selectedId ?? history.data?.[0]?.id ?? "";
  const detail = useQuery({
    ...queryOptions,
    queryKey: crossPromotionDirectOperationKeys.detail(
      workspaceId,
      actorId,
      operationId,
    ),
    queryFn: ({ signal }) =>
      crossPromotionDirectOperationsApi.detail(scope!, operationId, signal),
    enabled: watching && Boolean(operationId),
  });
  const {
    data: current,
    isFetching,
    isError: detailError,
    refetch: refreshDetail,
  } = detail;
  const { isError: historyError, refetch: refreshHistory } = history;
  const processing = current?.status === "PROCESSING";
  const poll = useRef({ operationId: "", count: 0 });
  const observed = useRef(new Set<string>());

  useEffect(() => {
    if (!open || poll.current.operationId !== operationId) {
      poll.current = { operationId, count: 0 };
    }
    if (
      !watching ||
      !processing ||
      isFetching ||
      detailError ||
      poll.current.count >= MAX_BACKGROUND_REFRESHES
    )
      return;
    const timer = window.setTimeout(() => {
      if (document.visibilityState === "hidden") return;
      poll.current.count += 1;
      void refreshDetail({ cancelRefetch: false });
    }, POLL_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [
    detail.dataUpdatedAt,
    detailError,
    isFetching,
    open,
    operationId,
    processing,
    refreshDetail,
    watching,
  ]);

  useEffect(() => {
    if (!watching) return;
    const queryKey = crossPromotionDirectOperationKeys.history(
      workspaceId,
      actorId,
    );
    return () => {
      void client.cancelQueries({ queryKey, exact: true });
    };
  }, [actorId, client, watching, workspaceId]);

  useEffect(() => {
    if (!watching || !operationId) return;
    const queryKey = crossPromotionDirectOperationKeys.detail(
      workspaceId,
      actorId,
      operationId,
    );
    return () => {
      void client.cancelQueries({ queryKey, exact: true });
    };
  }, [actorId, client, operationId, watching, workspaceId]);

  useEffect(() => {
    if (!watching) return;
    const recover = () => {
      if (document.visibilityState === "hidden") return;
      if (historyError) void refreshHistory({ cancelRefetch: false });
      if (operationId && (processing || detailError)) {
        void refreshDetail({ cancelRefetch: false });
      }
    };
    window.addEventListener("online", recover);
    return () => window.removeEventListener("online", recover);
  }, [
    detailError,
    historyError,
    operationId,
    processing,
    refreshDetail,
    refreshHistory,
    watching,
  ]);

  useEffect(() => {
    if (
      !watching ||
      !current ||
      processing ||
      !isCurrentPromotionScope({ workspaceId, actorId })
    )
      return;
    const observation = JSON.stringify([
      workspaceId,
      actorId,
      current.id,
      current.status,
      current.scheduled,
    ]);
    if (observed.current.has(observation)) return;
    observed.current.add(observation);
    void withFreshApiReads(() =>
      Promise.all([
        client.invalidateQueries({
          queryKey: crossPromotionPlanKeys.combined,
          exact: true,
        }),
        client.invalidateQueries({
          queryKey: crossPromotionPlanKeys.list("DIRECT_MUTUAL"),
          exact: true,
        }),
        client.invalidateQueries({
          queryKey: telegramPublicationScheduleKeys.calendarRoot(),
        }),
      ]),
    ).catch(() => undefined);
  }, [actorId, client, current, processing, watching, workspaceId]);

  const check = useMutation({
    retry: false,
    networkMode: "always",
    mutationFn: ({
      requestScope,
      id,
    }: {
      requestScope: ApiRequestScope;
      id: string;
    }) => crossPromotionDirectOperationsApi.check(requestScope, id),
    onSuccess: async (result, { requestScope, id }) => {
      const { workspaceId, actorId } = requestScope;
      const detailKey = crossPromotionDirectOperationKeys.detail(
        workspaceId,
        actorId,
        id,
      );
      await client.cancelQueries({ queryKey: detailKey, exact: true });
      client.setQueryData(detailKey, result);
      const summary: CrossPromotionDirectOperationSummary = {
        id: result.id,
        planId: result.planId,
        status: result.status,
        title: result.title,
        createdAt: result.createdAt,
        scheduled: result.scheduled,
        total: result.total,
      };
      client.setQueryData<CrossPromotionDirectOperationSummary[]>(
        crossPromotionDirectOperationKeys.history(workspaceId, actorId),
        (previous) => previous?.map((row) => (row.id === id ? summary : row)),
      );
    },
  });
  const sameCheck =
    check.variables?.id === operationId &&
    samePromotionScope(scope, check.variables.requestScope);

  return {
    history,
    detail,
    operationId,
    checking: sameCheck && check.isPending,
    checkError: sameCheck && check.isError,
    check: () => {
      if (
        watching &&
        scope &&
        current?.status === "VERIFY" &&
        !check.isPending
      ) {
        check.mutate({ requestScope: scope, id: operationId });
      }
    },
  };
}
