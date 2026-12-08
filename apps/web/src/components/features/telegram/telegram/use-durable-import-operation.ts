"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { useDocumentVisibility } from "@/hooks/use-document-visibility";
import { accountApi } from "@/lib/api";
import { clearDurableCommandPointer, fingerprintCommandKey, persistDurableCommandPointer, readDurableCommandPointer } from "@/lib/durable-command-pointer";
import type { ApiRequestScope } from "@/lib/http/api-client";
import { accountKeys } from "@/lib/query-keys";
import { useAppShellWorkspace } from "@/providers/app-shell-workspace";

const STATUS_DELAY_MS = 2500;
const MAX_BACKGROUND_REFRESHES = 48;

function axiosErrorDetails(error: unknown) {
  return isAxiosError<{ code?: string }>(error)
    ? { status: error.response?.status, code: error.response?.data?.code }
    : {};
}

type ImportOperation = { id: string; status: string; updatedAt: string };
type ImportScope = {
  authScope: ApiRequestScope;
  key: QueryKey;
  id: string;
};
type ImportControl<Operation> = (
  scope: ApiRequestScope,
  operationId: string,
) => Promise<Operation>;
type ControlRequest<Operation> = {
  operationId: string;
  request: ImportScope;
  apply: ImportControl<Operation>;
  previousStatus?: string;
};

function isImportActive(operation: ImportOperation) {
  return operation.status === "PENDING" || operation.status === "RUNNING";
}

export function useDurableImportOperation<
  Operation extends ImportOperation,
  Input,
>({
  open,
  requestScope,
  listKeyFor,
  operationApi,
  onApplied,
  persistCommand = true,
  loadSelectedDetail = false,
  matchesOperation,
  requirePersistedCommand = true,
  createCommandId = () => `${Date.now()}:${crypto.randomUUID()}`,
}: {
  open: boolean;
  requestScope?: ApiRequestScope;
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
    cancel?: ImportControl<Operation>;
    commandKey: (workspaceId: string, actorId: string, input: Input) => string;
    hasAppliedItems: (operation: Operation) => boolean;
    recoveredCommand?: (operation: Operation) => { input: Input; clientCommandId: string } | undefined;
    expiredCode: string;
    errorDetails?: (error: unknown) => { status?: number; code?: string };
  };
  onApplied: (operation: Operation) => Promise<void>;
  persistCommand?: boolean;
  loadSelectedDetail?: boolean;
  matchesOperation?: (operation: Operation) => boolean;
  requirePersistedCommand?: boolean;
  createCommandId?: () => string;
}) {
  const errorDetails = operationApi.errorDetails ?? axiosErrorDetails;
  const client = useQueryClient();
  const shellWorkspace = useAppShellWorkspace();
  const workspaceId = requestScope?.workspaceId ?? shellWorkspace?.workspaceId ?? "";
  const { data: account } = useQuery({
    queryKey: accountKeys.shell(),
    queryFn: accountApi.shell,
    enabled: false,
  });
  const actorId = requestScope?.actorId ?? account?.id ?? "";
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
  const admissionSequence = useRef(0);
  const openedScope = useRef<string | null>(null);
  const wasWatching = useRef(false);
  const list = useQuery({
    queryKey: listKey,
    queryFn: ({ signal }) => operationApi.list(authScope, signal),
    placeholderData: () => undefined,
    enabled: false,
    retry: false,
  });
  const history = useMemo(() => list.data ?? [], [list.data]);
  const operations = useMemo(
    () => matchesOperation ? history.filter(matchesOperation) : history,
    [history, matchesOperation],
  );
  const preferred = operations.find(isImportActive) ?? operations[0];
  const selectedOperation = operations.find(
    ({ id }) => id === selectedByScope[scope],
  );
  const selectedId = selectedOperation?.id ?? preferred?.id;
  const detail = useQuery({
    queryKey: [...listKey, selectedId ?? ""],
    queryFn: ({ signal }) =>
      operationApi.detail(authScope, selectedId!, signal),
    placeholderData: () => undefined,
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
  const needsInitialDetail = loadSelectedDetail && Boolean(summary &&
    (!detail.data || detail.data.updatedAt < summary.updatedAt));
  const initialDetailRead = useRef("");
  useEffect(() => {
    if (!watching || !selectedId || !needsInitialDetail || checking || detailError) return;
    const key = JSON.stringify([scope, selectedId, summary?.updatedAt]);
    if (initialDetailRead.current === key) return;
    initialDetailRead.current = key;
    void refreshDetail({ cancelRefetch: false });
  }, [watching, selectedId, needsInitialDetail, checking, detailError,
    scope, summary?.updatedAt, refreshDetail]);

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
      !watching ||
      !operation ||
      active ||
      needsInitialDetail ||
      !operationApi.hasAppliedItems(operation)
    )
      return;
    const key = `${scope}:${operation.id}`;
    if (notified.current.has(key)) return;
    notified.current.add(key);
    void onApplied(operation).catch(() => undefined);
  }, [active, needsInitialDetail, onApplied, watching, operation, operationApi, scope]);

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
    ...(!persistCommand
      ? { gcTime: 0, networkMode: "always" as const, retry: false }
      : {}),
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
        commands.current.get(key) ?? createCommandId();
      let durableKey: string | undefined;
      if (persistCommand) {
        try {
          durableKey = await fingerprintCommandKey(key);
          clientCommandId = readDurableCommandPointer(durableKey, key) ?? clientCommandId;
          persistDurableCommandPointer(durableKey, clientCommandId, key);
        } catch (error) {
          if (requirePersistedCommand) throw error;
        }
      }
      commands.current.set(key, clientCommandId);
      const clearCommand = () => {
        if (commands.current.get(key) === clientCommandId)
          commands.current.delete(key);
        if (!durableKey) return;
        try {
          clearDurableCommandPointer(durableKey, clientCommandId, key);
        } catch { /* The authoritative receipt remains recoverable. */ }
      };
      let accepted: Operation;
      try {
        accepted = await operationApi.admit(
          request.authScope,
          input,
          clientCommandId,
        );
      } catch (error) {
        if (errorDetails(error).code === operationApi.expiredCode)
          clearCommand();
        throw error;
      }
      clearCommand();
      await record(accepted, request);
      return accepted;
    },
  });
  const control = useMutation({
    mutationFn: async ({
      operationId,
      request,
      apply,
    }: ControlRequest<Operation>) => {
      const result = await apply(request.authScope, operationId);
      await record(result, request);
      return result;
    },
  });
  const { reset: resetAdmission } = admission;
  useEffect(() => {
    if (!open || persistCommand) return;
    const activeCommands = commands.current;
    return () => {
      activeCommands.clear();
      admissionSequence.current += 1;
      resetAdmission();
    };
  }, [open, persistCommand, resetAdmission, scope]);

  const {
    refetch: refreshList,
    isError: listError,
    isPending: listPending,
    dataUpdatedAt: listUpdatedAt,
  } = list;
  const currentAdmission = admission.variables?.request.id === scope;
  const currentControl = control.variables?.request.id === scope;
  useEffect(() => {
    if (!watching || !persistCommand || !operationApi.recoveredCommand) return;
    let disposed = false;
    void (async () => {
      for (const receipt of history) {
        const recovered = operationApi.recoveredCommand?.(receipt);
        if (!recovered) continue;
        const key = operationApi.commandKey(workspaceId, actorId, recovered.input);
        let confirmed = commands.current.get(key) === recovered.clientCommandId;
        try {
          const durableKey = await fingerprintCommandKey(key);
          if (disposed) return;
          if (readDurableCommandPointer(durableKey, key) === recovered.clientCommandId) {
            clearDurableCommandPointer(durableKey, recovered.clientCommandId, key);
            confirmed = true;
          }
        } catch { /* A received server receipt still remains authoritative. */ }
        if (disposed || !confirmed) continue;
        if (commands.current.get(key) === recovered.clientCommandId) commands.current.delete(key);
        if (!matchesOperation || matchesOperation(receipt)) {
          setSelectedByScope((previous) => previous[scope] === receipt.id ? previous : { ...previous, [scope]: receipt.id });
        }
        if (currentAdmission && admission.isError && admission.variables &&
          operationApi.commandKey(workspaceId, actorId, admission.variables.input) === key) resetAdmission();
      }
    })();
    return () => { disposed = true; };
  }, [watching, persistCommand, operationApi, history, matchesOperation, workspaceId, actorId, scope,
    currentAdmission, admission.isError, admission.variables, resetAdmission]);

  const controlledOperation =
    operation?.id === control.variables?.operationId
      ? operation
      : operations.find(({ id }) => id === control.variables?.operationId);
  const controlError =
    currentControl &&
    control.isError &&
    (persistCommand ||
      !controlledOperation ||
      controlledOperation.status === control.variables?.previousStatus);
  const admissionError = errorDetails(admission.error);
  const controlStatus = errorDetails(control.error).status;
  const expired =
    currentAdmission && admissionError.code === operationApi.expiredCode;
  const uncertainAdmission =
    currentAdmission &&
    admission.isError &&
    !expired &&
    (admissionError.status === undefined || admissionError.status >= 500);
  const uncertainControl =
    !persistCommand &&
    controlError &&
    (controlStatus === undefined || controlStatus >= 500);

  useEffect(() => {
    const returning = watching && !wasWatching.current;
    wasWatching.current = watching;
    if (!open || !ready) openedScope.current = null;
    if (!watching) return;

    const recover = (visibilityReturn: boolean) => {
      if (document.visibilityState === "hidden") return;
      if (listError || listPending || uncertainAdmission || uncertainControl) {
        // A missing response can be reconciled in history without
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
    uncertainControl,
    watching,
  ]);

  const anyActive = operations.some((item) => isImportActive(item.id === operation?.id ? operation : item));
  return {
    ready,
    scopeKey: scope,
    active,
    anyActive,
    operation,
    operations: operations.map((item) =>
      item.id === operation?.id ? operation : item,
    ),
    loading: watching && list.isPending,
    refreshingHistory: watching && list.isFetching,
    readError: list.isError || detailError,
    checking,
    busy:
      (currentAdmission && admission.isPending) ||
      (currentControl && control.isPending),
    actionError: (currentAdmission && admission.isError) || controlError,
    commandExpired: expired,
    admit: async (input: Input) => {
      const sequence = ++admissionSequence.current;
      const accepted = await admission.mutateAsync({ input, request });
      if (!persistCommand && sequence === admissionSequence.current)
        resetAdmission();
      return accepted;
    },
    cancel: (operationId: string) => {
      if (operationApi.cancel) control.mutate({
        operationId,
        request,
        apply: operationApi.cancel,
        previousStatus: operation?.status,
      });
    },
    control: (operationId: string, apply: ImportControl<Operation>) =>
      control.mutate({
        operationId,
        request,
        apply,
        previousStatus: operation?.status,
      }),
    select,
    refresh: () => {
      refreshes.current.count = 0;
      if (!watching || document.visibilityState === "hidden") return;
      if (!selectedId || list.isError || uncertainAdmission || uncertainControl || (loadSelectedDetail && anyActive && !active)) {
        void refreshList({ cancelRefetch: false });
      } else {
        void refreshDetail({ cancelRefetch: false });
      }
    },
  };
}
