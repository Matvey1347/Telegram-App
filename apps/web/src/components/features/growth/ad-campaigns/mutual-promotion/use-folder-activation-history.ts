"use client";

import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { MutualPromotionActivationOperation } from "@telegram-system/shared";
import { useDocumentVisibility } from "@/hooks/use-document-visibility";
import { mutualPromotionActivationApi } from "@/lib/features/growth/mutual-promotion-activation-api";
import type { ApiRequestScope } from "@/lib/http/api-client";
import { mutualPromotionFolderKeys } from "@/lib/query-keys";
import { isCurrentPromotionScope } from "../use-cross-promotion-direct-scope";
import { refreshActivatedFolder } from "./use-folder-activation";

const POLL_DELAY_MS = 2500;
const MAX_REFRESHES = 48;
const queryOptions = {
  retry: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  staleTime: 0,
} as const;

export function folderActivationProcessing(
  operation?: MutualPromotionActivationOperation,
) {
  return Boolean(
    operation &&
    ["ACTIVE", "SCHEDULED"].includes(operation.status) &&
    operation.pending > 0,
  );
}

export function useFolderActivationHistory(
  open: boolean,
  scope: ApiRequestScope,
  selectedId: string | null,
) {
  const client = useQueryClient();
  const { workspaceId, actorId } = scope;
  const visible = useDocumentVisibility();
  const watching = open && visible;
  const history = useQuery({
    ...queryOptions,
    queryKey: mutualPromotionFolderKeys.activationHistory(workspaceId, actorId),
    queryFn: ({ signal }) =>
      mutualPromotionActivationApi.history(scope, signal),
    enabled: watching,
  });
  const operationId = selectedId ?? history.data?.[0]?.id ?? "";
  const detail = useQuery({
    ...queryOptions,
    queryKey: mutualPromotionFolderKeys.activationDetail(
      workspaceId,
      actorId,
      operationId,
    ),
    queryFn: ({ signal }) =>
      mutualPromotionActivationApi.detail(scope, operationId, signal),
    enabled: watching && Boolean(operationId),
  });
  const {
    data: current,
    isFetching,
    isError: detailError,
    refetch: refreshDetail,
  } = detail;
  const { isError: historyError, refetch: refreshHistory } = history;
  const processing = folderActivationProcessing(current);
  const poll = useRef({ operationId: "", count: 0 });
  const previous = useRef<MutualPromotionActivationOperation | undefined>(
    undefined,
  );

  // Only the selected receipt is polled, while the modal and tab are visible
  // and native preparation is pending. Stop on error, terminal/verification-only
  // state, close, scope change or at two minutes (48 × 2.5 seconds).
  useEffect(() => {
    if (!open || poll.current.operationId !== operationId)
      poll.current = { operationId, count: 0 };
    if (
      !watching ||
      !processing ||
      isFetching ||
      detailError ||
      poll.current.count >= MAX_REFRESHES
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
    return () => {
      void client.cancelQueries({
        queryKey: mutualPromotionFolderKeys.activationHistory(
          workspaceId,
          actorId,
        ),
        exact: true,
      });
    };
  }, [actorId, client, watching, workspaceId]);

  useEffect(() => {
    if (!watching || !operationId) return;
    return () => {
      void client.cancelQueries({
        queryKey: mutualPromotionFolderKeys.activationDetail(
          workspaceId,
          actorId,
          operationId,
        ),
        exact: true,
      });
    };
  }, [actorId, client, operationId, watching, workspaceId]);

  useEffect(() => {
    if (!watching) return;
    const recover = () => {
      if (document.visibilityState === "hidden") return;
      if (historyError) void refreshHistory({ cancelRefetch: false });
      if (operationId && (processing || detailError))
        void refreshDetail({ cancelRefetch: false });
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
      !isCurrentPromotionScope({ workspaceId, actorId })
    )
      return;
    const before = previous.current;
    previous.current = current;
    client.setQueryData<MutualPromotionActivationOperation[]>(
      mutualPromotionFolderKeys.activationHistory(workspaceId, actorId),
      (records) =>
        records?.map((record) => (record.id === current.id ? current : record)),
    );
    if (before?.id !== current.id) return;
    // Refresh real read models once the visible preparation settles or the
    // folder's lifecycle status changes, not once per delivery or poll.
    if (
      (folderActivationProcessing(before) && !processing) ||
      before.status !== current.status
    ) {
      void refreshActivatedFolder(client, current.folderId).catch(
        () => undefined,
      );
    }
  }, [actorId, client, current, processing, watching, workspaceId]);

  return { history, detail, operationId, processing };
}
