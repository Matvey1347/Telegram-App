"use client";

import { useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useDocumentVisibility } from "@/hooks/use-document-visibility";
import { isCurrentApiRequestScope } from "@/hooks/use-active-api-request-scope";
import { leadDiscoveryApi } from "@/lib/features/growth/lead-discovery-api";
import { leadKeys } from "@/lib/features/growth/lead-discovery-query";
import {
  assertActiveRequestScope,
  type ApiRequestScope,
} from "@/lib/http/api-client";

const REFRESH_MS = 5_000;
const MAX_REFRESHES = 24;

/** One explicitly opened source, bounded active-visible progress reads only. */
export function useLeadHistoryProgress(
  scope: ApiRequestScope,
  sourceId: string,
  blocked: boolean,
) {
  const { workspaceId, actorId } = scope;
  const request = useMemo(
    () => ({ workspaceId, actorId }),
    [workspaceId, actorId],
  );
  const visible = useDocumentVisibility();
  const pollCount = useRef(0);
  const query = useQuery({
    queryKey: leadKeys.history(workspaceId, actorId, sourceId),
    queryFn: async ({ signal }) => {
      assertActiveRequestScope(request);
      const result = await leadDiscoveryApi.pipelineProgress(
        request,
        sourceId,
        signal,
      );
      assertActiveRequestScope(request);
      return result;
    },
    enabled: visible,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
  const progress = query.data;
  const job = progress?.collection;
  const counts = progress?.analysis;
  const active =
    job?.status === "RUNNING" ||
    job?.status === "PAUSING" ||
    Boolean(
      progress?.admittedAiOperations ||
      (progress?.analysisEnabled &&
        (counts?.waiting || counts?.running || progress.reconciliationPending)),
    );
  const { refetch, dataUpdatedAt, isFetching, isSuccess } = query;
  useEffect(() => {
    if (
      !visible ||
      !active ||
      !isSuccess ||
      isFetching ||
      blocked ||
      pollCount.current >= MAX_REFRESHES
    )
      return;
    const timer = window.setTimeout(() => {
      if (
        document.visibilityState === "hidden" ||
        !isCurrentApiRequestScope(request)
      )
        return;
      pollCount.current++;
      void refetch({ cancelRefetch: false });
    }, REFRESH_MS);
    return () => window.clearTimeout(timer);
  }, [
    visible,
    active,
    isSuccess,
    isFetching,
    blocked,
    dataUpdatedAt,
    refetch,
    request,
  ]);
  return {
    query,
    visible,
    resetPoll: () => {
      pollCount.current = 0;
    },
  };
}
