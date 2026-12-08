"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type { TelegramManualSyncAdmission, TelegramManualSyncOperation } from "@telegram-system/shared";
import { telegramChannelsApi, withFreshApiReads } from "@/lib/api";
import { telegramChannelKeys, telegramPostKeys } from "@/lib/query-keys";
import { useDurableImportOperation } from "./use-durable-import-operation";

type ManualSyncInput = Omit<TelegramManualSyncAdmission, "clientCommandId">;

export function useManualChannelSync(open: boolean, channelId?: string) {
  const client = useQueryClient();
  const listKeyFor = useCallback((workspaceId: string, actorId: string) => telegramChannelKeys.manualSyncOperations(workspaceId, actorId, channelId), [channelId]);
  return useDurableImportOperation<TelegramManualSyncOperation, ManualSyncInput>({
    open,
    listKeyFor,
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
        scope: input.scope, channelId: input.channelId, section: input.section ?? "PUBLIC_INFO", ...(input.sections && { sections: [...input.sections].sort() }), saveSelection: Boolean(input.saveSelection), postLimit: input.postLimit ?? null,
      } : { ...input, ...(input.sections && { sections: [...input.sections].sort() }) }])}`,
      hasAppliedItems: (operation) => Boolean(operation.saveSelection) || operation.targets.some((target) => target.pointsUpserted != null || (target.processedPosts ?? 0) > 0 || (target.processedLinks ?? 0) > 0) ||
        (operation.section !== "BROADCAST_STATS" && operation.successful + operation.partial > 0),
      recoveredCommand: (receipt) => receipt.scope === "WORKSPACE" ? {
        input: receipt.section && receipt.section !== "PUBLIC_INFO" ? { scope: "WORKSPACE", section: receipt.section, ...(receipt.sections && { sections: receipt.sections }) } : { scope: "WORKSPACE" },
        clientCommandId: receipt.clientCommandId,
      } : receipt.channelId ? { input: { scope: "CHANNEL", channelId: receipt.channelId, section: receipt.section, ...(receipt.sections && { sections: receipt.sections }), saveSelection: receipt.saveSelection, postLimit: receipt.postLimit }, clientCommandId: receipt.clientCommandId } : undefined,
      expiredCode: "TELEGRAM_MANUAL_SYNC_COMMAND_EXPIRED",
    },
    onApplied: async (operation) => {
      if (operation.section === "BROADCAST_STATS" || operation.section === "PUBLIC_INFO_AND_STATS" || operation.sections?.includes("BROADCAST_STATS")) {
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
      const metricsChannels = new Set(operation.targets.filter(target => (target.section === "POST_METRICS" || target.section === "HISTORICAL_POSTS") && ((target.processedPosts ?? 0) > 0 || (target.pointsUpserted ?? 0) > 0 || target.status === "SUCCESS")).map(target => target.channelId));
      if (metricsChannels.size) await withFreshApiReads(() => client.invalidateQueries({ predicate: ({ queryKey }) => typeof queryKey[1] === "string" && metricsChannels.has(queryKey[1]) && ([telegramPostKeys.channelPosts("")[0], telegramChannelKeys.analytics("")[0], telegramChannelKeys.performanceHistory("", "30d")[0], telegramChannelKeys.analyticsSources()[0]].includes(queryKey[0] as never)) }));
      const managedChannels = new Set(operation.targets.filter(target => target.section === "MANAGED_POSTS" && ((target.processedPosts ?? 0) > 0 || target.status === "SUCCESS" || target.status === "PARTIAL")).map(target => target.channelId));
      if (managedChannels.size) await withFreshApiReads(() => client.invalidateQueries({ predicate: ({ queryKey }) => typeof queryKey[1] === "string" && managedChannels.has(queryKey[1]) && [telegramPostKeys.managedLists("")[0], telegramPostKeys.managedCalendar("")[0], telegramPostKeys.managedHistories("")[0], telegramPostKeys.postGroups("")[0], telegramPostKeys.linkTargets("")[0]].includes(queryKey[0] as never) }));
      const inviteChannels = new Set(operation.targets.filter(target => target.section === "INVITE_LINKS" && ((target.processedLinks ?? 0) > 0 || target.status === "SUCCESS" || target.status === "PARTIAL")).map(target => target.channelId));
      const audienceChannels = new Set(operation.targets.filter(target => target.section === "AUDIENCE_SNAPSHOT" && (target.snapshotsCreated ?? 0) > 0).map(target => target.channelId));
      if (inviteChannels.size || audienceChannels.size) await withFreshApiReads(() => client.invalidateQueries({ predicate: ({ queryKey }) => {
        if (inviteChannels.size && queryKey[0] === telegramChannelKeys.trafficAttributions()[0]) return true;
        const channelId = queryKey[1];
        if (typeof channelId !== "string") return false;
        return (inviteChannels.has(channelId) && queryKey[0] === telegramChannelKeys.inviteLinks("")[0]) || ((inviteChannels.has(channelId) || audienceChannels.has(channelId)) && [telegramChannelKeys.analytics("")[0], telegramChannelKeys.audienceSnapshots("")[0]].includes(queryKey[0] as never));
      } }));
      const affected = new Set(operation.targets.filter(({ status, processedPosts }) => status === "SUCCESS" || status === "PARTIAL" || (processedPosts ?? 0) > 0).map(({ channelId }) => channelId));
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
