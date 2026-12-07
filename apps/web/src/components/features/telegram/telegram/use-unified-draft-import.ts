"use client";

import { useCallback } from "react";
import type {
  TelegramDraftImportAdmission,
  TelegramDraftImportOperation,
} from "@telegram-system/shared";
import { telegramChannelsApi } from "@/lib/api";
import { telegramPostKeys } from "@/lib/query-keys";
import { useDurableImportOperation } from "./use-durable-import-operation";

type DraftImportInput = Omit<TelegramDraftImportAdmission, "clientCommandId">;

export function useUnifiedDraftImport({
  channelId,
  open,
  onApplied,
}: {
  channelId: string;
  open: boolean;
  onApplied: (operation: TelegramDraftImportOperation) => Promise<void>;
}) {
  const listKeyFor = useCallback(
    (workspaceId: string, actorId: string) =>
      telegramPostKeys.draftImportOperations(channelId, workspaceId, actorId),
    [channelId],
  );
  return useDurableImportOperation<
    TelegramDraftImportOperation,
    DraftImportInput
  >({
    open,
    onApplied,
    listKeyFor,
    operationApi: {
      list: (scope, signal) =>
        telegramChannelsApi.listDraftImports(channelId, scope, signal),
      detail: (scope, operationId, signal) =>
        telegramChannelsApi.getDraftImport(
          channelId,
          operationId,
          scope,
          signal,
        ),
      admit: (scope, input, clientCommandId) =>
        telegramChannelsApi.admitDraftImport(
          channelId,
          {
            ...input,
            clientCommandId,
          },
          scope,
        ),
      cancel: (scope, operationId) =>
        telegramChannelsApi.cancelDraftImport(channelId, operationId, scope),
      commandKey: (workspaceId, actorId, input) =>
        `telegram-draft-import:${JSON.stringify([workspaceId, actorId, channelId])}:${input.manifestHash}`,
      hasAppliedItems: ({ items }) =>
        items.some(({ status }) => status !== "FAILED"),
      expiredCode: "TELEGRAM_DRAFT_IMPORT_COMMAND_EXPIRED",
    },
  });
}
