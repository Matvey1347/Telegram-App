"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  CrmChatActivity,
  CrmConversationListItem,
  CrmMessageListItem,
  CrmCopilotSendApproval,
} from "@telegram-system/shared";
import { crmMessagesOptions } from "@/lib/features/growth/crm-chat-cache";
import { chatRequestFailure } from "@/lib/features/growth/crm-chat-actions-api";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import {
  appendCrmMessage,
  markOptimisticCrmMessageFailed,
  reconcileCrmConversationUnread,
  reconcileCrmMessage,
  telegramCrmKeys,
} from "@/lib/features/growth/telegram-crm-query";
import {
  patchInboxConversation,
  patchInboxMessage,
} from "@/lib/features/growth/crm-inbox-cache";

function optimisticMessage(
  conversation: CrmConversationListItem,
  text: string,
  key: string,
  ai?: CrmCopilotSendApproval,
  replyToMessageId?: string,
): CrmMessageListItem {
  const now = new Date().toISOString();
  return {
    id: `optimistic:${key}`,
    workspaceId: conversation.workspaceId,
    conversationId: conversation.id,
    telegramMessageId: `pending:${key}`,
    telegramMessageIdNumeric: null,
    clientIdempotencyKey: key,
    mtprotoAccountId: conversation.mtprotoAccountId,
    direction: "OUTBOUND",
    origin: "MANUAL",
    sentByMemberId: null,
    text,
    contentMetadata: ai || replyToMessageId ? { ...ai, ...(replyToMessageId ? { replyToMessageId } : {}) } : null,
    sentAt: now,
    editedAt: null,
    readState: "UNKNOWN",
    deliveryState: "PENDING",
    createdAt: now,
    sentByMember: null,
  };
}

export function useCrmThread(conversation: CrmConversationListItem) {
  const client = useQueryClient();
  const sending = useRef(false);
  const loadingOlder = useRef(false);
  const attemptedRecent = useRef(false);
  const [unknownSend, setUnknownSend] = useState(false);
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
  const refreshRecent = useMutation({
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
      if (result.presence) {
        client.setQueryData<Partial<Record<CrmChatActivity["kind"], CrmChatActivity>>>(telegramCrmKeys.conversationActivity(conversation.id),
          (current) => current?.presence ? current : { ...current, presence: result.presence });
      }
      if (result.scanned > 0) await query.refetch();
    },
    retry: false,
  });
  const { mutate: refreshCachedHistory, isPending: refreshingHistory } = refreshRecent;
  useEffect(() => {
    if (!query.isSuccess || refreshingHistory || importHistory.isPending || query.isFetching) return;
    const key = telegramCrmKeys.recentHistoryCheck(conversation.id);
    const lastChecked = client.getQueryData<number>(key);
    if ((!lastChecked || Date.now() - lastChecked >= 30 * 60_000) && !attemptedRecent.current) {
      attemptedRecent.current = true;
      refreshCachedHistory(undefined);
      return;
    }
    if (!lastChecked) return;
    // The latest Telegram page is reconciled above. Older stored pages may
    // still contain legacy rows after the user scrolls back.
    const page = query.data.pages.slice(1).find((candidate) => candidate.items.some((message) => {
      const meta = message.contentMetadata;
      return !message.deletedAt && message.telegramMessageIdNumeric != null &&
        ((meta?.forwarded && meta.telegramForwardVersion !== 2) ||
          (!message.text && !meta?.media && (!meta?.mediaType || meta.mediaType === "MessageMediaEmpty")));
    }));
    if (!page) return;
    const latestId = Math.max(0, ...page.items.map((message) => message.telegramMessageIdNumeric ?? 0));
    if (latestId <= 0 || latestId >= 2_147_483_647) return;
    const pageKey = [...key, latestId];
    if (client.getQueryData(pageKey)) return;
    client.setQueryData(pageKey, true);
    refreshCachedHistory({ before: latestId + 1 });
  }, [client, conversation.id, query.isSuccess, query.isFetching, query.data, importHistory.isPending, refreshCachedHistory, refreshingHistory]);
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
  const send = useMutation({
    mutationFn: ({
      body,
      key,
      ai,
      replyToMessageId,
    }: {
      body: string;
      key: string;
      ai?: CrmCopilotSendApproval;
      replyToMessageId?: string;
    }) =>
      telegramCrmApi.sendManualMessage(conversation.id, {
        text: body,
        clientIdempotencyKey: key,
        ...(ai ?? {}),
        ...(replyToMessageId ? { replyToMessageId } : {}),
      }),
    onMutate: ({ body, key, ai, replyToMessageId }) => {
      appendCrmMessage(
        client,
        conversation.id,
        optimisticMessage(conversation, body, key, ai, replyToMessageId),
      );
    },
    onSuccess: (result) => {
      reconcileCrmMessage(client, conversation.id, result.message);
      patchInboxMessage(client, result.message);
    },
    onError: (error, variables) => {
      const isKnownRejection = chatRequestFailure(error).status === "FAILED";
      if (isKnownRejection) markOptimisticCrmMessageFailed(client, conversation.id, variables.key);
      else {
        setUnknownSend(true);
        client.setQueryData<import("@tanstack/react-query").InfiniteData<import("@telegram-system/shared").CrmMessagesCursorPage>>(telegramCrmKeys.messagesInfinite(conversation.id), (data) => data ? { ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.map((item) => item.clientIdempotencyKey === variables.key ? { ...item, deliveryState: "UNKNOWN" } : item) })) } : data);
      }
    },
    onSettled: () => {
      sending.current = false;
    },
  });
  const checkSend = useMutation({
    mutationFn: () => send.variables ? telegramCrmApi.getManualSendReceipt(conversation.id, send.variables.key) : Promise.resolve(null),
    onSuccess: (result) => {
      if (!result) return;
      reconcileCrmMessage(client, conversation.id, result.message);
      patchInboxMessage(client, result.message);
      setUnknownSend(false);
    },
  });
  const sendText = async (
    body: string,
    key: string,
    ai?: CrmCopilotSendApproval,
    replyToMessageId?: string,
  ) => {
    if (
      !query.isSuccess ||
      !body.trim() ||
      body.length > 4096 ||
      sending.current ||
      unknownSend
    )
      return false;
    sending.current = true;
    try {
      await send.mutateAsync({ body: body.trim(), key, ai, replyToMessageId });
      return true;
    } catch {
      return false;
    }
  };
  return {
    query,
    messages,
    send,
    unknownSend,
    checkSend,
    sendText,
    markRead,
    importHistory,
    refreshRecent,
    hasOlder: query.hasNextPage || !history.exhausted,
    loadOlder: async () => {
      if (loadingOlder.current || query.isFetchingNextPage || importHistory.isPending || refreshRecent.isPending) return;
      loadingOlder.current = true;
      try {
        if (query.hasNextPage) {
          const next = await query.fetchNextPage();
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
