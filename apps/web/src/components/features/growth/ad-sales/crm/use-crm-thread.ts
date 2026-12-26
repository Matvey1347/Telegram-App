"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useMutationState,
  useQueryClient,
} from "@tanstack/react-query";
import { CRM_FORWARD_PRESENTATION_VERSION } from "@telegram-system/shared";
import type {
  CrmChatActivity,
  CrmConversationListItem,
  CrmMessageListItem,
} from "@telegram-system/shared";
import { crmMessagesOptions, patchCrmPeerAvatar } from "@/lib/features/growth/crm-chat-cache";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import {
  reconcileCrmConversationUnread,
  telegramCrmKeys,
} from "@/lib/features/growth/telegram-crm-query";
import { patchInboxConversation } from "@/lib/features/growth/crm-inbox-cache";
import { useCrmThreadSend } from "./use-crm-thread-send";

export function useCrmThread(conversation: CrmConversationListItem, localManualSend = false) {
  const client = useQueryClient();
  const loadingOlder = useRef(false);
  const attemptedRecent = useRef(false);
  const [history, setHistory] = useState<{ exhausted: boolean; before?: number }>({
    exhausted: conversation.historyExhausted,
  });
  const query = useInfiniteQuery(crmMessagesOptions(conversation.id));
  const messages = useMemo(() => {
    const unique = new Map<string, CrmMessageListItem>();
    for (const page of query.data?.pages ?? [])
      for (const message of page.items) unique.set(message.id, message);
    return [...unique.values()].sort(
      (a, b) => a.sentAt.localeCompare(b.sentAt) ||
        (a.telegramMessageIdNumeric != null && b.telegramMessageIdNumeric != null
          ? a.telegramMessageIdNumeric - b.telegramMessageIdNumeric
          : a.id.localeCompare(b.id)),
    );
  }, [query.data]);
  const importHistory = useMutation<Awaited<ReturnType<typeof telegramCrmApi.importHistory>>, Error, boolean>({
    mutationFn: () =>
      telegramCrmApi.importHistory(conversation.id, {
        limit: 51,
        ...(history.before ? { beforeTelegramMessageId: history.before } : {}),
      }),
    onSuccess: async (result, revealNextPage) => {
      setHistory({
        exhausted: result.exhausted,
        before: result.nextBeforeTelegramMessageId ?? undefined,
      });
      // Refetch the saved pages, then reveal newly imported rows in the same
      // interaction instead of requiring a second Load older click.
      const refreshed = await query.refetch();
      if (revealNextPage !== false && refreshed.data?.pages.at(-1)?.hasMore) await query.fetchNextPage();
    },
  });
  const recentHistoryKey = [...telegramCrmKeys.recentHistoryCheck(conversation.id), conversation.workspaceId];
  const refreshRecent = useMutation({
    mutationKey: recentHistoryKey,
    mutationFn: (repair?: { before?: number }) => telegramCrmApi.importHistory(conversation.id, {
      limit: 100,
      recent: true,
      ...(repair?.before ? { beforeTelegramMessageId: repair.before } : {}),
    }),
    onSuccess: async (result, repair) => {
      if (!repair) {
        client.setQueryData(telegramCrmKeys.recentHistoryCheck(conversation.id), Date.now());
        setHistory({
          exhausted: result.exhausted,
          before: result.nextBeforeTelegramMessageId ?? undefined,
        });
      }
      if (result.peerAvatar) patchCrmPeerAvatar(client, conversation, result.peerAvatar);
      if (result.presence) {
        client.setQueryData<Partial<Record<CrmChatActivity["kind"], CrmChatActivity>>>(telegramCrmKeys.conversationActivity(conversation.id),
          (current) => current?.presence ? current : { ...current, presence: result.presence });
      }
      if (result.imported > 0 || (result.updated ?? 0) > 0) await query.refetch();
    },
    retry: false,
  });
  // Strict Mode can detach the mount-time mutation observer before the request settles.
  // The cache remains subscribed and records the final state for this conversation.
  const recentHistoryAttempt = useMutationState({
    filters: { mutationKey: recentHistoryKey, exact: true },
    select: ({ state }) => ({
      status: state.status,
      variables: state.variables as { before?: number } | undefined,
    }),
  }).at(-1);
  const refreshingHistory = recentHistoryAttempt?.status === "pending";
  const { mutate: refreshCachedHistory } = refreshRecent;
  useEffect(() => {
    if (!query.isSuccess || refreshingHistory || importHistory.isPending || query.isFetching) return;
    const key = telegramCrmKeys.recentHistoryCheck(conversation.id);
    const lastChecked = client.getQueryData<number>(key);
    const attemptKey = [...key, conversation.workspaceId, "attempt"];
    const lastAttempt = client.getQueryData<number>(attemptKey);
    if ((!lastChecked || Date.now() - lastChecked >= 30 * 60_000) && !attemptedRecent.current &&
      (!lastAttempt || Date.now() - lastAttempt >= 5 * 60_000)) {
      attemptedRecent.current = true;
      client.setQueryData(attemptKey, Date.now());
      refreshCachedHistory(undefined);
      return;
    }
    if (!lastChecked) return;
    if (recentHistoryAttempt?.status === "error") return;
    // The latest Telegram page is reconciled above. Older stored pages may
    // still contain legacy rows after the user scrolls back.
    for (const page of query.data.pages.slice(1)) {
      const latestId = Math.max(0, ...page.items.map((message) => message.telegramMessageIdNumeric ?? 0));
      if (latestId <= 0 || latestId >= 2_147_483_647) continue;
      const pageKey = [...key, latestId];
      if (client.getQueryData(pageKey)) continue;
      const needsRepair = page.items.some((message) => {
        const meta = message.contentMetadata;
        const forward = meta?.forwarded;
        const missingAvatar = forward && typeof forward === "object" &&
          "avatarKey" in forward && typeof forward.avatarKey === "string" &&
          !("avatarPresentation" in forward && forward.avatarPresentation);
        return !message.deletedAt && message.telegramMessageIdNumeric != null &&
          ((forward && (meta.telegramForwardVersion !== CRM_FORWARD_PRESENTATION_VERSION || missingAvatar)) ||
            (!message.text && !meta?.media && (!meta?.mediaType || meta.mediaType === "MessageMediaEmpty")));
      });
      if (!needsRepair) continue;
      client.setQueryData(pageKey, true);
      refreshCachedHistory({ before: latestId + 1 });
      break;
    }
  }, [client, conversation.id, conversation.workspaceId, query.isSuccess, query.isFetching, query.data, importHistory.isPending, refreshCachedHistory, refreshingHistory, recentHistoryAttempt?.status]);
  const markRead = useMutation({
    mutationFn: (maxTelegramMessageId?: number) => telegramCrmApi.markConversationRead(conversation.id, maxTelegramMessageId),
    onSuccess: (result) => {
      reconcileCrmConversationUnread(
        client,
        conversation.id,
        conversation.contactId,
        result.unreadCount,
        conversation.unreadCount,
      );
      patchInboxConversation(client, conversation.id, {
        unreadCount: result.unreadCount,
        readState: result.unreadCount ? "UNREAD" : "READ",
      });
      void client.invalidateQueries({ queryKey: telegramCrmKeys.unread() });
      void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxFacets() });
      void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxFolders(), exact: true, refetchType: "active" });
    },
  });
  const sending = useCrmThreadSend(conversation, query.isSuccess, localManualSend);
  return {
    query,
    messages,
    ...sending,
    markRead,
    importHistory,
    refreshRecent: {
      mutate: refreshRecent.mutate,
      mutateAsync: refreshRecent.mutateAsync,
      variables: recentHistoryAttempt?.variables,
      isPending: refreshingHistory,
      isError: recentHistoryAttempt?.status === "error",
      isSuccess: recentHistoryAttempt?.status === "success",
    },
    hasOlder: query.hasNextPage || !history.exhausted,
    loadOlder: async () => {
      if (loadingOlder.current || query.isFetchingNextPage || importHistory.isPending || refreshingHistory) return;
      loadingOlder.current = true;
      try {
        if (query.hasNextPage) {
          const next = await query.fetchNextPage();
          if (next.isError) return;
          const before = history.before;
          const crossesRemoteCursor = before !== undefined && next.data?.pages.at(-1)?.items.some(
            (message) => message.telegramMessageIdNumeric != null && message.telegramMessageIdNumeric < before,
          );
          if (crossesRemoteCursor) await importHistory.mutateAsync(false);
        } else if (!history.exhausted) await importHistory.mutateAsync(true);
      } catch {
        // The mutation/query retains the error for the retryable thread state.
      } finally {
        loadingOlder.current = false;
      }
    },
  };
}
