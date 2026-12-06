"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { TelegramManualSyncAdmission, TelegramManualSyncOperation } from "@telegram-system/shared";
import { telegramChannelsApi } from "@/lib/api";
import { telegramChannelKeys } from "@/lib/query-keys";
import { useDurableImportOperation } from "./use-durable-import-operation";

type ManualSyncInput = Omit<TelegramManualSyncAdmission, "clientCommandId">;

export function useManualChannelSync(open: boolean) {
  const client = useQueryClient();
  return useDurableImportOperation<TelegramManualSyncOperation, ManualSyncInput>({
    open,
    listKeyFor: telegramChannelKeys.manualSyncOperations,
    loadSelectedDetail: true,
    requirePersistedCommand: true,
    createCommandId: () => crypto.randomUUID(),
    operationApi: {
      list: async (scope, signal) => (await telegramChannelsApi.listManualSyncOperations(scope, signal))
        .map((entry) => ({ ...entry, targets: [] })),
      detail: (scope, id, signal) => telegramChannelsApi.getManualSyncOperation(scope, id, signal),
      admit: (scope, input, clientCommandId) =>
        telegramChannelsApi.admitManualSyncOperation(scope, { ...input, clientCommandId }),
      cancel: (scope, id) => telegramChannelsApi.cancelManualSyncOperation(scope, id),
      commandKey: (workspaceId, actorId, input) => `telegram-manual-sync:${JSON.stringify([workspaceId, actorId, input])}`,
      hasAppliedItems: ({ successful, partial }) => successful + partial > 0,
      recoveredCommand: (receipt) => receipt.scope === "WORKSPACE" ? { input: { scope: "WORKSPACE" }, clientCommandId: receipt.clientCommandId } : undefined,
      expiredCode: "TELEGRAM_MANUAL_SYNC_COMMAND_EXPIRED",
    },
    onApplied: async (operation) => {
      const affected = new Set(operation.targets.filter(({ status }) => status === "SUCCESS" || status === "PARTIAL").map(({ channelId }) => channelId));
      await Promise.all([
        client.invalidateQueries({ queryKey: telegramChannelKeys.cardLists() }),
        client.invalidateQueries({ queryKey: telegramChannelKeys.lists() }),
        client.invalidateQueries({ queryKey: telegramChannelKeys.selects() }),
        client.invalidateQueries({
          predicate: ({ queryKey }) => queryKey[0] === "telegram-channels" && queryKey[1] === "detail" &&
            typeof queryKey[2] === "string" && affected.has(queryKey[2]),
        }),
      ]);
    },
  });
}
