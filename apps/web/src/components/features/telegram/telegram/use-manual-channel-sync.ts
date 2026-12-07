"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { TelegramManualSyncAdmission, TelegramManualSyncOperation } from "@telegram-system/shared";
import { telegramChannelsApi, withFreshApiReads } from "@/lib/api";
import { telegramChannelKeys } from "@/lib/query-keys";
import { useDurableImportOperation } from "./use-durable-import-operation";

type ManualSyncInput = Omit<TelegramManualSyncAdmission, "clientCommandId">;

export function useManualChannelSync(open: boolean, channelId?: string) {
  const client = useQueryClient();
  return useDurableImportOperation<TelegramManualSyncOperation, ManualSyncInput>({
    open,
    listKeyFor: (workspaceId, actorId) => telegramChannelKeys.manualSyncOperations(workspaceId, actorId, channelId),
    ...(channelId && { matchesOperation: (operation: TelegramManualSyncOperation) => operation.scope === "CHANNEL" && operation.channelId === channelId }),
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
      commandKey: (workspaceId, actorId, input) => `telegram-manual-sync:${JSON.stringify([workspaceId, actorId, input.scope === "CHANNEL" ? {
        scope: input.scope, channelId: input.channelId, section: input.section ?? "PUBLIC_INFO", saveSelection: Boolean(input.saveSelection), postLimit: input.postLimit ?? null,
      } : input])}`,
      hasAppliedItems: (operation) => Boolean(operation.saveSelection) || operation.targets.some((target) => target.pointsUpserted != null) ||
        (operation.section !== "BROADCAST_STATS" && operation.successful + operation.partial > 0),
      recoveredCommand: (receipt) => receipt.scope === "WORKSPACE" ? {
        input: receipt.section && receipt.section !== "PUBLIC_INFO" ? { scope: "WORKSPACE", section: receipt.section } : { scope: "WORKSPACE" },
        clientCommandId: receipt.clientCommandId,
      } : receipt.channelId ? { input: { scope: "CHANNEL", channelId: receipt.channelId, section: receipt.section, saveSelection: receipt.saveSelection, postLimit: receipt.postLimit }, clientCommandId: receipt.clientCommandId } : undefined,
      expiredCode: "TELEGRAM_MANUAL_SYNC_COMMAND_EXPIRED",
    },
    onApplied: async (operation) => {
      if (operation.section === "BROADCAST_STATS" || operation.section === "PUBLIC_INFO_AND_STATS") {
        const affected = new Set(operation.targets.filter(({ pointsUpserted }) => pointsUpserted != null).map(({ channelId }) => channelId));
        const analyticsKey = telegramChannelKeys.analytics("")[0];
        const sourcesKey = telegramChannelKeys.analyticsSources()[0];
        const historyKey = telegramChannelKeys.performanceHistory("", "30d")[0];
        await withFreshApiReads(() => client.invalidateQueries({
          predicate: ({ queryKey }) => ((queryKey[0] === analyticsKey || queryKey[0] === sourcesKey || queryKey[0] === historyKey) &&
            typeof queryKey[1] === "string" && affected.has(queryKey[1])) || (queryKey[0] === sourcesKey && queryKey.length === 1),
        }));
        if (operation.section === "BROADCAST_STATS" && !operation.saveSelection) return;
      }
      const affected = new Set(operation.targets.filter(({ status }) => status === "SUCCESS" || status === "PARTIAL").map(({ channelId }) => channelId));
      if (operation.saveSelection && operation.channelId) affected.add(operation.channelId);
      await withFreshApiReads(() => Promise.all([
        client.invalidateQueries({ queryKey: telegramChannelKeys.cardLists() }),
        client.invalidateQueries({ queryKey: telegramChannelKeys.lists() }),
        client.invalidateQueries({ queryKey: telegramChannelKeys.selects() }),
        client.invalidateQueries({
          predicate: ({ queryKey }) => queryKey[0] === "telegram-channels" && queryKey[1] === "detail" &&
            typeof queryKey[2] === "string" && affected.has(queryKey[2]),
        }),
      ]));
    },
  });
}
