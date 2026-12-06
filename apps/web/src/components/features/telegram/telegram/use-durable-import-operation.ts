"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { isAxiosError } from "axios";
import type { TelegramDraftImportOperation } from "@telegram-system/shared";
import { useDocumentVisibility } from "@/hooks/use-document-visibility";
import { accountApi } from "@/lib/api";
import type { ApiRequestScope } from "@/lib/http/api-client";
import { accountKeys } from "@/lib/query-keys";
import { useAppShellWorkspace } from "@/providers/app-shell-workspace";

const STATUS_DELAY_MS = 2500;
const MAX_BACKGROUND_REFRESHES = 48;

function commandExpired(error: unknown, expiredCode: string) {
  return (
    isAxiosError<{ code?: string }>(error) &&
    error.response?.data?.code === expiredCode
  );
}

type ImportOperation = Pick<
  TelegramDraftImportOperation,
  "id" | "status" | "updatedAt"
>;
type ImportScope = {
  authScope: ApiRequestScope;
  key: QueryKey;
  id: string;
};

function isImportActive(operation: ImportOperation) {
  return operation.status === "PENDING" || operation.status === "RUNNING";
}

export function useDurableImportOperation<
  Operation extends ImportOperation,
  Input,
>({
  open,
  listKeyFor,
  operationApi,
  onApplied,
}: {
  open: boolean;
  listKeyFor: (workspaceId: string, actorId: string) => QueryKey;
  operationApi: {
    list: (scope: ApiRequestScope, signal: AbortSignal) => Promise<Operation[]>;
    detail: (
      scope: ApiRequestScope,
      operationId: string,
      signal: AbortSignal,
    ) => Promise<Operation>;
    admit: (
      scope: ApiRequestScope,
      input: Input,
      clientCommandId: string,
    ) => Promise<Operation>;
    cancel: (scope: ApiRequestScope, operationId: string) => Promise<Operation>;
    commandKey: (workspaceId: string, actorId: string, input: Input) => string;
    hasAppliedItems: (operation: Operation) => boolean;
    expiredCode: string;
  };
  onApplied: () => Promise<void>;
}) {
  const client = useQueryClient();
  const workspaceId = useAppShellWorkspace()?.workspaceId ?? "";
  const { data: account } = useQuery({
    queryKey: accountKeys.shell(),
    queryFn: accountApi.shell,
    enabled: false,
  });
  const actorId = account?.id ?? "";
  const ready = Boolean(actorId && workspaceId);
  const listKey = useMemo(
    () => listKeyFor(workspaceId, actorId),
    [actorId, listKeyFor, workspaceId],
  );
  const scope = JSON.stringify(listKey);
  const authScope = { workspaceId, actorId };
  const request: ImportScope = {
    authScope,
    key: listKey,
    id: scope,
  };
  const visible = useDocumentVisibility();
  const watching = open && visible && ready;
  const [selectedByScope, setSelectedByScope] = useState<
    Record<string, string>
  >({});
  const select = (id: string) =>
    setSelectedByScope((previous) => ({ ...previous, [scope]: id }));
  const notified = useRef(new Set<string>());
  const refreshes = useRef({ id: "", count: 0 });
  const commands = useRef(new Map<string, string>());
  const openedScope = useRef<string | null>(null);
  const wasWatching = useRef(false);
  const list = useQuery({
    queryKey: listKey,
    queryFn: ({ signal }) => operationApi.list(authScope, signal),
    enabled: false,
    retry: false,
  });
  const operations = list.data ?? [];
  const preferred = operations.find(isImportActive) ?? operations[0];
  const selectedOperation = operations.find(
    ({ id }) => id === selectedByScope[scope],
  );
  const selectedId = selectedOperation?.id ?? preferred?.id;
  const detail = useQuery({
    queryKey: [...listKey, selectedId ?? ""],
    queryFn: ({ signal }) =>
      operationApi.detail(authScope, selectedId!, signal),
    enabled: false,
    retry: false,
  });
  const summary = selectedOperation ?? preferred;
  const operation =
    detail.data && (!summary || detail.data.updatedAt >= summary.updatedAt)
      ? detail.data
      : summary;
  const active = Boolean(operation && isImportActive(operation));
  const {
    refetch: refreshDetail,
    isFetching: checking,
    dataUpdatedAt,
  } = detail;
  const detailError =
    detail.isError && detail.errorUpdatedAt >= list.dataUpdatedAt;

  useEffect(() => {
    if (!watching || !active) {
      refreshes.current = { id: "", count: 0 };
      return;
    }
    if (!selectedId || checking || detailError) return;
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
    checking,
    dataUpdatedAt,
    detailError,
    refreshDetail,
    selectedId,
    watching,
  ]);

  useEffect(() => {
    if (!watching) return;
    return () => {
      wasWatching.current = false;
      void client.cancelQueries({
        queryKey: listKey,
      });
    };
  }, [client, listKey, watching]);

  useEffect(() => {
    if (
      !open ||
      !operation ||
      active ||
      !operationApi.hasAppliedItems(operation)
    )
      return;
    const key = `${scope}:${operation.id}`;
    if (notified.current.has(key)) return;
    notified.current.add(key);
    void onApplied().catch(() => undefined);
  }, [active, onApplied, open, operation, operationApi, scope]);

  const record = async (result: Operation, operationScope: ImportScope) => {
    const detailKey = [...operationScope.key, result.id];
    await client.cancelQueries({ queryKey: operationScope.key });
    client.setQueryData(detailKey, result);
    client.setQueryData<Operation[]>(operationScope.key, (previous) => {
      const current = previous ?? [];
      const known = current.some(({ id }) => id === result.id);
      return known
        ? current.map((item) => (item.id === result.id ? result : item))
        : [result, ...current].slice(0, 20);
    });
    setSelectedByScope((previous) => ({
      ...previous,
      [operationScope.id]: result.id,
    }));
  };

  const admission = useMutation({
    mutationFn: async ({
      input,
      request,
    }: {
      input: Input;
      request: ImportScope;
    }) => {
      const key = operationApi.commandKey(
        request.authScope.workspaceId,
        request.authScope.actorId,
        input,
      );
      let clientCommandId =
        commands.current.get(key) ?? `${Date.now()}:${crypto.randomUUID()}`;
      try {
        clientCommandId = sessionStorage.getItem(key) ?? clientCommandId;
        sessionStorage.setItem(key, clientCommandId);
      } catch {
        // Keep retry identity in memory when session storage is disabled.
      }
      commands.current.set(key, clientCommandId);
      const clearCommand = () => {
        commands.current.delete(key);
        try {
          if (sessionStorage.getItem(key) === clientCommandId)
            sessionStorage.removeItem(key);
        } catch {
          // In-memory cleanup is sufficient when storage is disabled.
        }
      };
      let accepted: Operation;
      try {
        accepted = await operationApi.admit(
          request.authScope,
          input,
          clientCommandId,
        );
      } catch (error) {
        if (commandExpired(error, operationApi.expiredCode)) clearCommand();
        throw error;
      }
      clearCommand();
      await record(accepted, request);
      return accepted;
    },
  });
  const cancellation = useMutation({
    mutationFn: async ({
      operationId,
      request,
    }: {
      operationId: string;
      request: ImportScope;
    }) => {
      const result = await operationApi.cancel(request.authScope, operationId);
      await record(result, request);
      return result;
    },
  });

  const {
    refetch: refreshList,
    isError: listError,
    isPending: listPending,
    dataUpdatedAt: listUpdatedAt,
  } = list;
  const currentAdmission = admission.variables?.request.id === scope;
  const currentCancellation = cancellation.variables?.request.id === scope;
  const expired =
    currentAdmission &&
    commandExpired(admission.error, operationApi.expiredCode);
  const uncertainAdmission =
    currentAdmission &&
    admission.isError &&
    !expired &&
    (!isAxiosError(admission.error) ||
      !admission.error.response ||
      admission.error.response.status >= 500);

  useEffect(() => {
    const returning = watching && !wasWatching.current;
    wasWatching.current = watching;
    if (!open || !ready) openedScope.current = null;
    if (!watching) return;

    const recover = (visibilityReturn: boolean) => {
      if (document.visibilityState === "hidden") return;
      if (listError || listPending || uncertainAdmission) {
        // A missing admission response can be reconciled in history without
        // submitting its mutation again.
        void refreshList({ cancelRefetch: false });
      } else if (
        active &&
        selectedId &&
        (detailError ||
          !visibilityReturn ||
          Date.now() - Math.max(listUpdatedAt, dataUpdatedAt) >=
            STATUS_DELAY_MS)
      ) {
        void refreshDetail({ cancelRefetch: false });
      }
    };

    if (openedScope.current !== scope) {
      openedScope.current = scope;
      void refreshList({ cancelRefetch: false });
    } else if (returning) {
      recover(true);
    }
    const online = () => recover(false);
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, [
    active,
    dataUpdatedAt,
    detailError,
    listError,
    listPending,
    listUpdatedAt,
    open,
    ready,
    refreshDetail,
    refreshList,
    scope,
    selectedId,
    uncertainAdmission,
    watching,
  ]);

  return {
    ready,
    active,
    operation,
    operations: operations.map((item) =>
      item.id === operation?.id ? operation : item,
    ),
    loading: watching && list.isPending,
    readError: list.isError || detailError,
    checking,
    busy:
      (currentAdmission && admission.isPending) ||
      (currentCancellation && cancellation.isPending),
    actionError:
      (currentAdmission && admission.isError) ||
      (currentCancellation && cancellation.isError),
    commandExpired: expired,
    admit: (input: Input) => admission.mutateAsync({ input, request }),
    cancel: (operationId: string) =>
      cancellation.mutate({ operationId, request }),
    select,
    refresh: () => {
      refreshes.current.count = 0;
      void (selectedId && !list.isError ? refreshDetail() : list.refetch());
    },
  };
}
