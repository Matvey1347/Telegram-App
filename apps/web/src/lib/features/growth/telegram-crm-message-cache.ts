import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import type { CrmMessageListItem, CrmMessagesCursorPage } from "@telegram-system/shared";
import { telegramCrmKeys } from "./telegram-crm-query";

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
