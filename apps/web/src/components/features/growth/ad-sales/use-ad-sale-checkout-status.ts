"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { TelegramAdSaleCheckoutOperation } from "@telegram-system/shared";
import { useDocumentVisibility } from "@/hooks/use-document-visibility";
import { telegramAdSalesApi } from "@/lib/api";
import type { ApiRequestScope } from "@/lib/http/api-client";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";

const STATUS_DELAY_MS = 2500;
const MAX_BACKGROUND_REFRESHES = 48;

function isActive(operation?: TelegramAdSaleCheckoutOperation) {
  return operation?.status === "PENDING" || operation?.status === "RUNNING";
}

export function useAdSaleCheckoutStatus(
  scope: ApiRequestScope,
  open: boolean,
  initialOperationId?: string,
  onSettled?: (operation: TelegramAdSaleCheckoutOperation) => void,
) {
  const queryClient = useQueryClient();
  const visible = useDocumentVisibility();
  const watching =
    open && visible && Boolean(scope.workspaceId && scope.actorId);
  const { actorId, workspaceId } = scope;
  const listKey = useMemo(
    () => telegramAdSalesKeys.checkoutOperations(workspaceId, actorId),
    [workspaceId, actorId],
  );
  const [picked, setPicked] = useState<{ openedWith?: string; id: string }>();
  const [verification, setVerification] = useState<{
    id: string;
    pending: boolean;
    failed: boolean;
  }>();
  const history = useQuery({
    queryKey: listKey,
    queryFn: ({ signal }) =>
      telegramAdSalesApi.listCheckoutOperations(scope, signal),
    enabled: watching,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const operations = history.data ?? [];
  const wantedId =
    picked?.openedWith === initialOperationId ? picked?.id : initialOperationId;
  const selection =
    operations.find(({ id }) => id === wantedId) ??
    operations.find(isActive) ??
    operations[0];
  const selectedId = selection?.id ?? wantedId;
  const detail = useQuery({
    queryKey: telegramAdSalesKeys.checkoutOperation(
      workspaceId,
      actorId,
      selectedId ?? "",
    ),
    queryFn: ({ signal }) =>
      telegramAdSalesApi.getCheckoutOperation(scope, selectedId!, signal),
    enabled: watching && Boolean(selectedId && !selection),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const operation =
    detail.data && (!selection || detail.dataUpdatedAt >= history.dataUpdatedAt)
      ? detail.data
      : selection;
  const detailError =
    detail.isError && detail.errorUpdatedAt >= history.dataUpdatedAt;
  const { refetch: refreshDetail, isFetching, dataUpdatedAt } = detail;
  const active = isActive(operation);
  const refreshes = useRef({ id: "", count: 0 });
  const seenActive = useRef(new Set<string>());
  const notified = useRef(new Set<string>());

  // Only the selected active receipt gets scheduled reads, capped at two
  // minutes per selection or manual refresh while the dialog is visible.
  useEffect(() => {
    if (!watching || !active) {
      refreshes.current = { id: "", count: 0 };
      return;
    }
    if (!selectedId || isFetching || detailError) return;
    if (refreshes.current.id !== selectedId)
      refreshes.current = { id: selectedId, count: 0 };
    if (refreshes.current.count >= MAX_BACKGROUND_REFRESHES) return;
    const timer = window.setTimeout(() => {
      if (document.visibilityState === "hidden") return;
      refreshes.current.count += 1;
      void refreshDetail();
    }, STATUS_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [
    active,
    dataUpdatedAt,
    detailError,
    isFetching,
    refreshDetail,
    selectedId,
    watching,
  ]);

  useEffect(() => {
    if (!watching) return;
    return () => {
      void queryClient.cancelQueries({ queryKey: listKey });
    };
  }, [listKey, queryClient, watching]);

  useEffect(() => {
    if (!open || !operation) return;
    if (isActive(operation)) {
      seenActive.current.add(operation.id);
      return;
    }
    if (
      !seenActive.current.has(operation.id) ||
      notified.current.has(operation.id)
    )
      return;
    notified.current.add(operation.id);
    onSettled?.(operation);
  }, [onSettled, open, operation]);

  const verify = async () => {
    if (
      !watching ||
      !operation?.stages.some(({ status }) => status === "CHECK_REQUIRED") ||
      (verification?.id === operation.id && verification.pending)
    )
      return;
    setVerification({ id: operation.id, pending: true, failed: false });
    try {
      const current = await telegramAdSalesApi.checkCheckoutOperation(
        scope,
        operation.id,
      );
      await queryClient.cancelQueries({ queryKey: listKey });
      queryClient.setQueryData(
        telegramAdSalesKeys.checkoutOperation(workspaceId, actorId, current.id),
        current,
      );
      queryClient.setQueryData<TelegramAdSaleCheckoutOperation[]>(
        listKey,
        (previous) =>
          previous?.map((entry) => (entry.id === current.id ? current : entry)),
      );
      setVerification({ id: operation.id, pending: false, failed: false });
      if (
        current.stages.some(
          (stage) =>
            stage.status === "SCHEDULED" &&
            operation.stages.some(
              ({ placementId, status }) =>
                placementId === stage.placementId &&
                status === "CHECK_REQUIRED",
            ),
        )
      )
        onSettled?.(current);
    } catch {
      setVerification({ id: operation.id, pending: false, failed: true });
    }
  };

  return {
    operations,
    operation,
    loading: watching && !operation && (history.isPending || detail.isFetching),
    readError: history.isError || detailError,
    checking: detail.isFetching || history.isFetching,
    verifying: verification?.id === operation?.id && verification?.pending,
    verificationError:
      verification?.id === operation?.id && verification?.failed,
    verify,
    select: (id: string) => setPicked({ openedWith: initialOperationId, id }),
    refresh: () => {
      refreshes.current.count = 0;
      if (selectedId && !history.isError) void refreshDetail();
      else void history.refetch();
    },
  };
}
