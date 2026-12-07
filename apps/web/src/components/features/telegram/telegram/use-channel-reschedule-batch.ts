"use client";

import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { TelegramRescheduleBatchOperation } from "@telegram-system/shared";
import { api, type ApiRequestScope } from "@/lib/http/api-client";
import { accountKeys, telegramPostKeys } from "@/lib/query-keys";
import { invalidateManagedPostScheduleReads } from "./managed-post-cache";
import { accountApi } from "@/lib/api";
import { useAppShellWorkspace } from "@/providers/app-shell-workspace";
import { useDocumentVisibility } from "@/hooks/use-document-visibility";
import { useDurableImportOperation } from "./use-durable-import-operation";

const config = (expectedScope: ApiRequestScope, signal?: AbortSignal) => ({
  expectedScope,
  signal,
  headers: { "X-Bypass-Response-Cache": "1" },
  feedback: { mode: "managed" as const },
});

export function useChannelRescheduleBatch(open: boolean, channelId: string) {
  const client = useQueryClient();
  const path = `/telegram-channels/${encodeURIComponent(channelId)}/managed-posts/reschedule-operations`;
  const listKeyFor = useCallback(
    (workspaceId: string, actorId: string) =>
      telegramPostKeys.rescheduleOperations(channelId, workspaceId, actorId),
    [channelId],
  );
  return useDurableImportOperation<TelegramRescheduleBatchOperation, undefined>(
    {
      open,
      listKeyFor,
      loadSelectedDetail: true,
      operationApi: {
        list: async (scope, signal) =>
          (
            await api.get<TelegramRescheduleBatchOperation[]>(
              path,
              config(scope, signal),
            )
          ).data,
        detail: async (scope, id, signal) =>
          (
            await api.get<TelegramRescheduleBatchOperation>(
              `${path}/${encodeURIComponent(id)}`,
              config(scope, signal),
            )
          ).data,
        admit: async (scope, _input, clientCommandId) =>
          (
            await api.post<TelegramRescheduleBatchOperation>(
              path,
              { clientCommandId },
              config(scope),
            )
          ).data,
        cancel: async (scope, id) =>
          (
            await api.post<TelegramRescheduleBatchOperation>(
              `${path}/${encodeURIComponent(id)}/cancel`,
              {},
              config(scope),
            )
          ).data,
        commandKey: (workspaceId, actorId) =>
          JSON.stringify([
            "channel-reschedule-batch",
            workspaceId,
            actorId,
            channelId,
          ]),
        recoveredCommand: (receipt) => ({
          clientCommandId: receipt.clientCommandId,
          input: undefined,
        }),
        hasAppliedItems: (receipt) =>
          receipt.completed > 0 && receipt.status !== "CANCELLED",
        expiredCode: "TELEGRAM_RESCHEDULE_BATCH_COMMAND_EXPIRED",
      },
      onApplied: async () => {
        await Promise.all([
          client.invalidateQueries({
            queryKey: telegramPostKeys.managedLists(channelId),
          }),
          invalidateManagedPostScheduleReads(client, channelId),
          client.invalidateQueries({
            queryKey: telegramPostKeys.managedHistories(channelId),
          }),
          client.invalidateQueries({
            queryKey: telegramPostKeys.linkTargets(channelId),
          }),
          client.invalidateQueries({
            queryKey: telegramPostKeys.postGroups(channelId),
          }),
        ]);
      },
    },
  );
}

export function useChannelRescheduleBatchPage(
  open: boolean,
  channelId: string,
  operationId: string,
  offset: number,
) {
  const workspaceId = useAppShellWorkspace()?.workspaceId ?? "";
  const actorId =
    useQuery({
      queryKey: accountKeys.shell(),
      queryFn: accountApi.shell,
      enabled: false,
    }).data?.id ?? "";
  const visible = useDocumentVisibility();
  return useQuery({
    queryKey: [
      ...telegramPostKeys.rescheduleOperations(channelId, workspaceId, actorId),
      operationId,
      "items",
      offset,
    ],
    queryFn: async ({ signal }) =>
      (
        await api.get<TelegramRescheduleBatchOperation>(
          `/telegram-channels/${encodeURIComponent(channelId)}/managed-posts/reschedule-operations/${encodeURIComponent(operationId)}?offset=${offset}`,
          config({ workspaceId, actorId }, signal),
        )
      ).data,
    enabled:
      open &&
      visible &&
      Boolean(workspaceId && actorId && operationId && offset),
    retry: false,
    refetchOnWindowFocus: false,
  });
}
