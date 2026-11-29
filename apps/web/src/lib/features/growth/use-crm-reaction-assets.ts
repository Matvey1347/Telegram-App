"use client";

import { useMemo } from "react";
import { useQueries, type UseQueryResult } from "@tanstack/react-query";
import { crmMessageCustomEmojiIds, type CrmMessageListItem, type CrmReactionAssetsResponse, type ResolvedEmoji } from "@telegram-system/shared";
import { crmChatActionsApi } from "./crm-chat-actions-api";
import { telegramCrmKeys } from "./telegram-crm-query";

function groupMessageAssets(messages: CrmMessageListItem[]) {
  const witnesses = new Map<string, string>();
  for (const message of messages) {
    if (message.deletedAt || message.deliveryState === "PENDING") continue;
    for (const id of crmMessageCustomEmojiIds(message.contentMetadata)) {
      if (!witnesses.has(id)) witnesses.set(id, message.id);
    }
  }
  const documents = [...witnesses.keys()].sort();
  const batches = [];
  for (let offset = 0; offset < documents.length; offset += 5) {
    const documentIds = documents.slice(offset, offset + 5);
    batches.push({
      documentIds,
      messageIds: [...new Set(documentIds.map((id) => witnesses.get(id)!))],
    });
  }
  return batches;
}

function combineAssets(results: UseQueryResult<CrmReactionAssetsResponse>[]) {
  const assets: Record<string, ResolvedEmoji> = {};
  for (const { data } of results) if (data) Object.assign(assets, data.items);
  return assets;
}

/** One bounded request per group of messages containing custom reactions. */
export function useCrmReactionAssets(workspaceId: string, conversationId: string, messages: CrmMessageListItem[]) {
  const groups = useMemo(() => groupMessageAssets(messages), [messages]);
  const queries = useMemo(() => groups.map((group) => ({
    queryKey: telegramCrmKeys.reactionAssets(workspaceId, conversationId, group.documentIds.join(",")),
    queryFn: ({ signal }: { signal: AbortSignal }) => crmChatActionsApi.reactionAssets(conversationId, group.messageIds, group.documentIds, signal),
    staleTime: (query: { state: { data?: CrmReactionAssetsResponse } }) =>
      Object.keys(query.state.data?.items ?? {}).length === group.documentIds.length ? 30 * 60_000 : 60_000,
    refetchOnWindowFocus: false,
    retryOnMount: false,
    gcTime: 5 * 60_000,
    retry: false,
  })), [groups, workspaceId, conversationId]);
  return useQueries({ queries, combine: combineAssets });
}
