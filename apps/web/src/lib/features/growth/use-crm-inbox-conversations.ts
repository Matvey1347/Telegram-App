"use client";

import { useEffect } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { listCrmInboxConversations, type CrmInboxConversationParams } from "./crm-inbox-api";
import { telegramCrmKeys } from "./telegram-crm-query";

export const crmAllInboxParams = { filter: "ALL", limit: 100 } as const;

export function useCrmInboxConversations(params: CrmInboxConversationParams, loadAll: boolean) {
  const query = useInfiniteQuery({
    queryKey: telegramCrmKeys.inboxConversationsList(params),
    queryFn: ({ pageParam, signal }) => listCrmInboxConversations(params, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page, _pages, _cursor, cursors) =>
      page.hasMore && page.nextCursor && !cursors.includes(page.nextCursor) ? page.nextCursor : undefined,
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: !loadAll,
  });
  const { fetchNextPage, hasNextPage, isFetching, isError } = query;
  useEffect(() => {
    if (!loadAll || !hasNextPage || isFetching || isError) return;
    void fetchNextPage({ cancelRefetch: false });
  }, [fetchNextPage, hasNextPage, isError, isFetching, loadAll]);

  return query;
}
