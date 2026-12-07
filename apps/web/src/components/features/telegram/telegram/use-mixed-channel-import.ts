"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { TelegramMixedChannelImportOperation } from "@telegram-system/shared";
import { telegramChannelsApi } from "@/lib/api";
import { fingerprintCommandKey } from "@/lib/durable-command-pointer";
import {
  MIXED_IMPORT_COMMAND_EXPIRED,
  PrivateChannelImportRequestError,
} from "@/lib/features/telegram/telegram-private-channel-import-api";
import { telegramChannelKeys } from "@/lib/query-keys";
import { useDurableImportOperation } from "./use-durable-import-operation";

export function useMixedChannelImport(open: boolean) {
  const client = useQueryClient();
  const pendingInputs = useRef(new Map<string, string[]>());
  const projectedChannels = useRef(new Map<string, string>());
  const job = useDurableImportOperation<
    TelegramMixedChannelImportOperation,
    { inputKey: string; retryKey: string }
  >({
    open,
    listKeyFor: telegramChannelKeys.mixedImportOperations,
    operationApi: {
      list: (scope, signal) =>
        telegramChannelsApi.listMixedChannelImports(scope, signal),
      detail: (scope, id, signal) =>
        telegramChannelsApi.getMixedChannelImport(scope, id, signal),
      admit: (scope, { inputKey }, clientCommandId) => {
        const inputs = pendingInputs.current.get(inputKey);
        pendingInputs.current.delete(inputKey);
        if (!inputs)
          throw new PrivateChannelImportRequestError(undefined, "ERR_CANCELED");
        return telegramChannelsApi.admitMixedChannelImport(scope, {
          inputs,
          clientCommandId,
        });
      },
      cancel: (scope, id) =>
        telegramChannelsApi.cancelMixedChannelImport(scope, id),
      commandKey: (workspaceId, actorId, { retryKey }) =>
        JSON.stringify([
          "mixed-channel-import",
          workspaceId,
          actorId,
          retryKey,
        ]),
      hasAppliedItems: ({ publicImport, privateImports }) =>
        Boolean(
          publicImport?.items.some((item) => item.status === "IMPORTED") ||
          privateImports.some((item) => item.status === "SUCCESS"),
        ),
      expiredCode: MIXED_IMPORT_COMMAND_EXPIRED,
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
  useEffect(() => {
    if (!open) return;
    const pending = pendingInputs.current;
    return () => pending.clear();
  }, [open, job.scopeKey]);
  useEffect(() => {
    if (!open || !job.active || !job.operation) return;
    const ids = [
      ...(job.operation.publicImport?.items.flatMap((item) =>
        item.status === "IMPORTED" ? [item.channelId] : [],
      ) ?? []),
      ...job.operation.privateImports.flatMap((item) =>
        item.status === "SUCCESS" && item.channelId ? [item.channelId] : [],
      ),
    ].sort();
    if (!ids.length) return;
    const key = JSON.stringify([job.scopeKey, job.operation.id]);
    const revision = JSON.stringify(ids);
    if (projectedChannels.current.get(key) === revision) return;
    projectedChannels.current.set(key, revision);
    void Promise.all([
      client.invalidateQueries({ queryKey: telegramChannelKeys.cardLists() }),
      client.invalidateQueries({ queryKey: telegramChannelKeys.lists() }),
      client.invalidateQueries({ queryKey: telegramChannelKeys.selects() }),
    ]);
  }, [client, job.active, job.operation, job.scopeKey, open]);
  return {
    ...job,
    admit: async (inputs: string[]) => {
      const retryKey = await fingerprintCommandKey(JSON.stringify(inputs));
      const inputKey = crypto.randomUUID();
      pendingInputs.current.set(inputKey, inputs);
      return job
        .admit({ inputKey, retryKey })
        .finally(() => pendingInputs.current.delete(inputKey));
    },
    check: (parentId: string, childId: string) =>
      job.control(parentId, async (scope, id) => {
        await telegramChannelsApi.checkPrivateChannelImport(scope, childId);
        return telegramChannelsApi.getMixedChannelImport(scope, id);
      }),
  };
}
