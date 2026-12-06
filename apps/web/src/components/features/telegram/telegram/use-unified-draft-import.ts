"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import type {
  TelegramDraftImportAdmission,
  TelegramDraftImportOperation,
} from "@telegram-system/shared";
import { useDocumentVisibility } from "@/hooks/use-document-visibility";
import { accountApi, telegramChannelsApi } from "@/lib/api";
import { accountKeys, telegramPostKeys } from "@/lib/query-keys";
import { useAppShellWorkspace } from "@/providers/app-shell-workspace";

const STATUS_DELAY_MS = 2500;
const MAX_BACKGROUND_REFRESHES = 48;

function commandExpired(error: unknown) {
  return (
    isAxiosError<{ code?: string }>(error) &&
    error.response?.data?.code === "TELEGRAM_DRAFT_IMPORT_COMMAND_EXPIRED"
  );
}

export function isDraftImportActive(operation: TelegramDraftImportOperation) {
  return operation.status === "PENDING" || operation.status === "RUNNING";
}

export function useUnifiedDraftImport({
  channelId,
  open,
  onApplied,
}: {
  channelId: string;
  open: boolean;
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
  const scope = JSON.stringify([workspaceId, actorId, channelId]);
  const visible = useDocumentVisibility();
  const watching = open && visible && ready;
  const [selected, setSelected] = useState<{ scope: string; id: string }>();
  const notified = useRef(new Set<string>());
  const refreshes = useRef({ id: "", count: 0 });
  const commands = useRef(new Map<string, string>());
  const openedScope = useRef<string | null>(null);
  const wasWatching = useRef(false);
  const keys = [channelId, workspaceId, actorId] as const;
  const listKey = telegramPostKeys.draftImportOperations(...keys);
  const list = useQuery({
    queryKey: listKey,
    queryFn: ({ signal }) =>
      telegramChannelsApi.listDraftImports(channelId, signal),
    enabled: false,
    retry: false,
  });
  const operations = list.data ?? [];
  const preferred = operations.find(isDraftImportActive) ?? operations[0];
  const selectedOperation =
    selected?.scope === scope
      ? operations.find(({ id }) => id === selected.id)
      : undefined;
  const selectedId = selectedOperation?.id ?? preferred?.id;
  const detail = useQuery({
    queryKey: telegramPostKeys.draftImportOperation(...keys, selectedId ?? ""),
    queryFn: ({ signal }) =>
      telegramChannelsApi.getDraftImport(channelId, selectedId!, signal),
    enabled: false,
    retry: false,
  });
  const summary = selectedOperation ?? preferred;
  const operation =
    detail.data && (!summary || detail.data.updatedAt >= summary.updatedAt)
      ? detail.data
      : summary;
  const active = Boolean(operation && isDraftImportActive(operation));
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
        queryKey: telegramPostKeys.draftImportOperations(
          channelId,
          workspaceId,
          actorId,
        ),
      });
    };
  }, [actorId, channelId, client, watching, workspaceId]);

  useEffect(() => {
    if (
      !open ||
      !operation ||
      active ||
      !operation.items.some(({ status }) => status === "CREATED")
    )
      return;
    const key = `${scope}:${operation.id}`;
    if (notified.current.has(key)) return;
    notified.current.add(key);
    void onApplied().catch(() => undefined);
  }, [active, onApplied, open, operation, scope]);

  const record = async (result: TelegramDraftImportOperation) => {
    const detailKey = telegramPostKeys.draftImportOperation(...keys, result.id);
    await client.cancelQueries({ queryKey: listKey });
    client.setQueryData(detailKey, result);
    client.setQueryData<TelegramDraftImportOperation[]>(listKey, (previous) => {
      const current = previous ?? [];
      const known = current.some(({ id }) => id === result.id);
      return known
        ? current.map((item) => (item.id === result.id ? result : item))
        : [result, ...current].slice(0, 20);
    });
    setSelected({ scope, id: result.id });
  };

  const admission = useMutation({
    mutationFn: async (
      payload: Omit<TelegramDraftImportAdmission, "clientCommandId">,
    ) => {
      const key = `telegram-draft-import:${scope}:${payload.manifestHash}`;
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
      let accepted: TelegramDraftImportOperation;
      try {
        accepted = await telegramChannelsApi.admitDraftImport(channelId, {
          ...payload,
          clientCommandId,
        });
      } catch (error) {
        if (commandExpired(error)) clearCommand();
        throw error;
      }
      clearCommand();
      await record(accepted);
      return accepted;
    },
  });
  const cancellation = useMutation({
    mutationFn: async (operationId: string) => {
      const result = await telegramChannelsApi.cancelDraftImport(
        channelId,
        operationId,
      );
      await record(result);
      return result;
    },
  });

  const {
    refetch: refreshList,
    isError: listError,
    isPending: listPending,
    dataUpdatedAt: listUpdatedAt,
  } = list;
  const uncertainAdmission =
    admission.isError &&
    !commandExpired(admission.error) &&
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
    busy: admission.isPending || cancellation.isPending,
    actionError: admission.isError || cancellation.isError,
    commandExpired: commandExpired(admission.error),
    admit: admission.mutateAsync,
    cancel: cancellation.mutate,
    select: (id: string) => setSelected({ scope, id }),
    refresh: () => {
      refreshes.current.count = 0;
      void (selectedId && !list.isError ? refreshDetail() : list.refetch());
    },
  };
}
