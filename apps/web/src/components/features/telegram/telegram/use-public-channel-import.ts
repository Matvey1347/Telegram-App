"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { TelegramPublicChannelImportOperation } from "@telegram-system/shared";
import { telegramChannelsApi } from "@/lib/api";
import { telegramChannelKeys } from "@/lib/query-keys";
import { useDurableImportOperation } from "./use-durable-import-operation";

export function usePublicChannelImport(open: boolean) {
  const client = useQueryClient();
  const operation = useDurableImportOperation<
    TelegramPublicChannelImportOperation,
    { inputs: string[]; initialSync?: true }
  >({
    open,
    listKeyFor: telegramChannelKeys.publicImportOperations,
    operationApi: {
      list: (scope, signal) =>
        telegramChannelsApi.listPublicChannelImports(scope, signal),
      detail: (scope, operationId, signal) =>
        telegramChannelsApi.getPublicChannelImport(scope, operationId, signal),
      admit: (scope, input, clientCommandId) =>
        telegramChannelsApi.admitPublicChannelImport(scope, {
          ...input,
          clientCommandId,
        }),
      cancel: (scope, operationId) =>
        telegramChannelsApi.cancelPublicChannelImport(scope, operationId),
      commandKey: (workspaceId, actorId, input) =>
        `telegram-public-channel-import:${JSON.stringify([workspaceId, actorId, input.inputs, ...(input.initialSync ? [true] : [])])}`,
      hasAppliedItems: ({ items }) =>
        items.some(({ status }) => status === "IMPORTED"),
      expiredCode: "TELEGRAM_PUBLIC_CHANNEL_IMPORT_COMMAND_EXPIRED",
    },
    onApplied: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: telegramChannelKeys.cardLists() }),
        client.invalidateQueries({ queryKey: telegramChannelKeys.lists() }),
        client.invalidateQueries({ queryKey: telegramChannelKeys.selects() }),
      ]);
    },
  });
  return {
    ...operation,
    admit: (inputs: string[], initialSync = false) =>
      operation.admit({ inputs, ...(initialSync && { initialSync: true }) }),
  };
}
