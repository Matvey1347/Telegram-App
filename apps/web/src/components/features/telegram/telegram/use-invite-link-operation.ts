"use client";

import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { TelegramInviteLinkOperation, TelegramInviteLinkOperationItemInput } from "@telegram-system/shared";
import { telegramChannelsApi } from "@/lib/api";
import { telegramChannelKeys } from "@/lib/query-keys";
import { useDurableImportOperation } from "./use-durable-import-operation";

export function useInviteLinkOperation(channelId: string | null, open: boolean) {
  const client = useQueryClient();
  const listKeyFor = useCallback((workspaceId: string, actorId: string) =>
    telegramChannelKeys.inviteLinkOperations(workspaceId, actorId, channelId), [channelId]);
  const matchesOperation = useCallback(({ items }: TelegramInviteLinkOperation) =>
    channelId === null || items.some((item) => item.channelId === channelId), [channelId]);
  const operation = useDurableImportOperation<TelegramInviteLinkOperation, TelegramInviteLinkOperationItemInput[]>({
    open: open && channelId !== "",
    matchesOperation,
    listKeyFor,
    operationApi: {
      list: telegramChannelsApi.listInviteLinkOperations,
      detail: telegramChannelsApi.getInviteLinkOperation,
      admit: (scope, items, clientCommandId) => telegramChannelsApi.admitInviteLinkOperation(scope, { items, clientCommandId }),
      cancel: telegramChannelsApi.cancelInviteLinkOperation,
      // Share the unresolved admission pointer across the catalog and inline forms.
      commandKey: (workspaceId, actorId) => `telegram-invite-link-operation:${JSON.stringify([workspaceId, actorId])}`,
      recoveredCommand: ({ clientCommandId }) => ({ input: [], clientCommandId }),
      hasAppliedItems: ({ items }) => items.some((item) => item.status === "SUCCESS" && item.result),
      expiredCode: "TELEGRAM_INVITE_LINK_COMMAND_EXPIRED",
    },
    onApplied: async ({ items }) => {
      const channels = new Set(items.filter(({ status, result }) => status === "SUCCESS" && result).map((item) => item.channelId));
      await Promise.all([...channels].map((id) => client.invalidateQueries({ queryKey: telegramChannelKeys.inviteLinks(id), refetchType: "none" })));
    },
  });
  return {
    ...operation,
    retry: (operationId: string) => operation.control(operationId, telegramChannelsApi.retryInviteLinkOperation),
  };
}
