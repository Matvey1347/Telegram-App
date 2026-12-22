import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import type {
  CrmContactDetail,
  CrmContactsListResult,
  CrmConversationListItem,
  CrmConversationsListResult,
  CrmMessageListItem,
  CrmMessagesCursorPage,
} from "@telegram-system/shared";
import { patchCrmConversation, telegramCrmKeys } from "./telegram-crm-query";

export function appendCrmMessage(
  queryClient: QueryClient,
  conversationId: string,
  message: CrmMessageListItem,
) {
  queryClient.setQueryData<InfiniteData<CrmMessagesCursorPage, string | null>>(
    telegramCrmKeys.messagesInfinite(conversationId),
    (current) => {
      if (!current) {
        return {
          pages: [{ items: [message], nextCursor: null, hasMore: false }],
          pageParams: [null],
        };
      }
      const alreadyPresent = current.pages.some((page) =>
        page.items.some(
          (item) =>
            item.id === message.id ||
            (message.clientIdempotencyKey &&
              item.clientIdempotencyKey === message.clientIdempotencyKey),
        ),
      );
      if (alreadyPresent) return current;
      return {
        ...current,
        pages: current.pages.map((page, index) =>
          index === 0 ? { ...page, items: [...page.items, message] } : page,
        ),
      };
    },
  );
}

export function reconcileCrmMessage(
  queryClient: QueryClient,
  conversationId: string,
  message: CrmMessageListItem,
) {
  queryClient.setQueryData<InfiniteData<CrmMessagesCursorPage, string | null>>(
    telegramCrmKeys.messagesInfinite(conversationId),
    (current) => {
      if (!current) return current;
      let found = false;
      const pages = current.pages.map((page) => ({
        ...page,
        items: page.items.flatMap((item) => {
          if (
            item.id === message.id ||
            (message.clientIdempotencyKey &&
              item.clientIdempotencyKey === message.clientIdempotencyKey)
          ) {
            if (found) return [];
            found = true;
            if (item.deletedAt && !message.deletedAt) return [item];
            if (item.editedAt && (!message.editedAt || item.editedAt > message.editedAt)) return [item];
            return [message];
          }
          return [item];
        }),
      }));
      if (!found && pages[0])
        pages[0] = { ...pages[0], items: [...pages[0].items, message] };
      return { ...current, pages };
    },
  );
}

export function markOptimisticCrmMessageFailed(
  queryClient: QueryClient,
  conversationId: string,
  clientIdempotencyKey: string,
) {
  queryClient.setQueryData<InfiniteData<CrmMessagesCursorPage, string | null>>(
    telegramCrmKeys.messagesInfinite(conversationId),
    (current) =>
      current
        ? {
            ...current,
            pages: current.pages.map((page) => ({
              ...page,
              items: page.items.map((item) =>
                item.id === `optimistic:${clientIdempotencyKey}`
                  ? { ...item, deliveryState: "FAILED" as const }
                  : item,
              ),
            })),
          }
        : current,
  );
}

export function applyCrmReplyMessage(
  queryClient: QueryClient,
  contactId: string,
  direction: CrmMessageListItem["direction"],
) {
  queryClient.setQueriesData<CrmContactsListResult>(
    { queryKey: telegramCrmKeys.contactLists() },
    (current) =>
      current
        ? {
            ...current,
            items: current.items.map((item) => {
              if (item.id !== contactId) return item;
              const inboundMessageCount =
                item.replySummary.inboundMessageCount +
                (direction === "INBOUND" ? 1 : 0);
              const outboundMessageCount =
                item.replySummary.outboundMessageCount +
                (direction === "OUTBOUND" ? 1 : 0);
              const firstInbound =
                inboundMessageCount === 1 && outboundMessageCount === 0;
              return {
                ...item,
                replySummary: {
                  ...item.replySummary,
                  inboundMessageCount,
                  outboundMessageCount,
                  muted: false,
                  unreadCount:
                    item.replySummary.unreadCount +
                    (direction === "INBOUND" ? 1 : 0),
                  status:
                    direction === "OUTBOUND"
                      ? "WAITING_FOR_CLIENT"
                      : firstInbound
                        ? "FIRST_INBOUND_UNREAD"
                        : "CONVERSATION_UNANSWERED_UNREAD",
                },
              };
            }),
          }
        : current,
  );
}

export function changeCrmContactUnread(
  queryClient: QueryClient,
  contactId: string,
  delta: number,
) {
  queryClient.setQueryData<CrmContactDetail>(
    telegramCrmKeys.contactDetail(contactId),
    (current) =>
      current
        ? {
            ...current,
            unreadCount: Math.max(0, current.unreadCount + delta),
          }
        : current,
  );
}

export function reconcileCrmConversationUnread(
  queryClient: QueryClient,
  conversationId: string,
  contactId: string | null,
  unreadCount: number,
  fallbackUnreadCount = 0,
) {
  const listed = queryClient
    .getQueriesData<CrmConversationsListResult>({
      queryKey: telegramCrmKeys.conversationLists(),
    })
    .flatMap(([, data]) => data?.items ?? [])
    .find((item) => item.id === conversationId);
  const direct = queryClient.getQueryData<CrmConversationListItem>(
    telegramCrmKeys.conversationDetail(conversationId),
  );
  const previousUnread =
    listed?.unreadCount ?? direct?.unreadCount ?? fallbackUnreadCount;
  patchCrmConversation(queryClient, conversationId, {
    unreadCount,
    readState: unreadCount ? "UNREAD" : "READ",
  });
  if (contactId && previousUnread !== unreadCount) {
    changeCrmContactUnread(
      queryClient,
      contactId,
      unreadCount - previousUnread,
    );
  }
}
