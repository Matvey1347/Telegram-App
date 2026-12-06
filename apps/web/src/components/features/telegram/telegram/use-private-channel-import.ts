"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { TelegramPrivateChannelImportOperation } from "@telegram-system/shared";
import { telegramChannelsApi } from "@/lib/api";
import {
  PRIVATE_IMPORT_COMMAND_EXPIRED,
  PrivateChannelImportRequestError,
} from "@/lib/features/telegram/telegram-private-channel-import-api";
import { telegramChannelKeys } from "@/lib/query-keys";
import { useDurableImportOperation } from "./use-durable-import-operation";

type PrivateAdmission = { inputKey: string; retryKey: string };

export function usePrivateChannelImport(open: boolean) {
  const client = useQueryClient();
  const pendingInputs = useRef(new Map<string, string>());
  const operation = useDurableImportOperation<
    TelegramPrivateChannelImportOperation,
    PrivateAdmission
  >({
    open,
    persistCommand: false,
    listKeyFor: telegramChannelKeys.privateImportOperations,
    operationApi: {
      list: (scope, signal) =>
        telegramChannelsApi.listPrivateChannelImports(scope, signal),
      detail: (scope, id, signal) =>
        telegramChannelsApi.getPrivateChannelImport(scope, id, signal),
      admit: (scope, { inputKey }, clientCommandId) => {
        const input = pendingInputs.current.get(inputKey);
        pendingInputs.current.delete(inputKey);
        if (!input)
          throw new PrivateChannelImportRequestError(undefined, "ERR_CANCELED");
        return telegramChannelsApi.admitPrivateChannelImport(scope, {
          input,
          clientCommandId,
        });
      },
      cancel: (scope, id) =>
        telegramChannelsApi.cancelPrivateChannelImport(scope, id),
      commandKey: (workspaceId, actorId, { retryKey }) =>
        JSON.stringify([workspaceId, actorId, retryKey]),
      hasAppliedItems: ({ status, channelId }) =>
        status === "SUCCESS" && Boolean(channelId),
      expiredCode: PRIVATE_IMPORT_COMMAND_EXPIRED,
      errorDetails: (error) =>
        error instanceof PrivateChannelImportRequestError ? error : {},
    },
    onApplied: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: telegramChannelKeys.cardLists() }),
        client.invalidateQueries({ queryKey: telegramChannelKeys.lists() }),
        client.invalidateQueries({ queryKey: telegramChannelKeys.selects() }),
      ]);
    },
  });
  const { scopeKey } = operation;
  useEffect(() => {
    if (!open) return;
    const pending = pendingInputs.current;
    return () => pending.clear();
  }, [open, scopeKey]);
  return {
    ...operation,
    admit: (input: string, retryKey: string) => {
      const inputKey = crypto.randomUUID();
      pendingInputs.current.set(inputKey, input);
      return operation.admit({ inputKey, retryKey }).finally(() => {
        pendingInputs.current.delete(inputKey);
      });
    },
    check: (operationId: string) =>
      operation.control(
        operationId,
        telegramChannelsApi.checkPrivateChannelImport,
      ),
  };
}
