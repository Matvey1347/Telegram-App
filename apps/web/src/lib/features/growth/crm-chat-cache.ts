import { infiniteQueryOptions, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import type { CrmConversationListItem, CrmConversationState, CrmMessageListItem, CrmMessagesCursorPage, CrmPeerSummary, ResolvedEmoji } from "@telegram-system/shared";
import { findInboxConversation, patchInboxConversation, mergeInboxFirstPage, type CrmInboxData } from "./crm-inbox-cache";
import { listCrmInboxConversations, type CrmInboxConversationParams } from "./crm-inbox-api";
import { telegramCrmApi } from "./telegram-crm-api";
import { telegramCrmKeys } from "./telegram-crm-query";

export const crmMessagesOptions = (conversationId: string) => infiniteQueryOptions({
  queryKey: telegramCrmKeys.messagesInfinite(conversationId),
  queryFn: ({ pageParam, signal }) => telegramCrmApi.listMessages(conversationId, pageParam, 50, signal),
  initialPageParam: null as string | null,
  getNextPageParam: (page) => page.hasMore ? page.nextCursor : undefined,
  staleTime: 5 * 60_000,
  gcTime: 10 * 60_000,
});

/** Update existing list pages and the active header from the same authoritative photo. */
export function patchCrmPeerAvatar(
  client: QueryClient,
  conversation: Pick<CrmConversationListItem, "id" | "workspaceId">,
  avatar: Extract<ResolvedEmoji, { type: "image" }>,
) {
  const patch = (peer: CrmPeerSummary): CrmPeerSummary => ({
    ...peer, photoUrl: avatar.url, avatarPresentation: avatar,
  });
  client.setQueriesData<CrmInboxData>({ queryKey: telegramCrmKeys.inboxConversations() }, (data) => {
    if (!data) return data;
    let changed = false;
    const pages = data.pages.map((page) => {
      if (!page.items.some((item) => item.workspaceId === conversation.workspaceId && item.peer.id === avatar.id)) return page;
      changed = true;
      return { ...page, items: page.items.map((item) =>
        item.workspaceId === conversation.workspaceId && item.peer.id === avatar.id
          ? { ...item, peer: patch(item.peer) } : item) };
    });
    return changed ? { ...data, pages } : data;
  });
  client.setQueryData<CrmConversationListItem>(telegramCrmKeys.conversationDetail(conversation.id), (data) =>
    data?.workspaceId === conversation.workspaceId && data.peer.id === avatar.id
      ? { ...data, peer: patch(data.peer) } : data);
}

/** Edits/reactions change preview content, never message facts or sales attention. */
export function patchEditedInboxMessage(client: QueryClient, message: CrmMessageListItem) {
  const current = findInboxConversation(client, message.conversationId);
  if (current?.lastMessage?.id !== message.id) return;
  patchInboxConversation(client, message.conversationId, { lastMessage: { ...message, text: message.text?.slice(0, 240) ?? null } });
}
export function patchDeletedChatMessages(client: QueryClient, conversationId: string, ids: string[]) {
  const tombstones = new Set(ids);
  client.setQueryData<InfiniteData<CrmMessagesCursorPage, string | null>>(telegramCrmKeys.messagesInfinite(conversationId), (data) => data ? { ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.map((item) => tombstones.has(item.id) ? { ...item, deletedAt: item.deletedAt ?? new Date().toISOString(), text: null, contentMetadata: null } : item) })) } : data);
}

/** Deletion receipt has IDs only; refresh server-derived active list heads, preserving loaded tails. */
export function reconcileDeletedInboxHeads(client: QueryClient) {
  void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxConversations(), refetchType: "none" });
  for (const query of client.getQueryCache().findAll({ queryKey: telegramCrmKeys.inboxConversations(), type: "active" })) {
    const params = query.queryKey[2] as CrmInboxConversationParams;
    void listCrmInboxConversations(params, null).then((page) => {
      if (client.getQueryCache().find({ queryKey: query.queryKey, exact: true }) !== query) return;
      client.setQueryData<CrmInboxData>(query.queryKey, (current) => mergeInboxFirstPage(current, page));
    }).catch(() => { /* Keep stale data for reconnect or manual refresh; do not retry/poll. */ });
  }
}

/** Drop erased history from mounted and cached threads before refreshing derived counters. */
export async function reconcileDeletedConversation(client: QueryClient, id: string, state: CrmConversationState) {
  const messages = { queryKey: telegramCrmKeys.messagesInfinite(id), exact: true };
  const lists = { queryKey: telegramCrmKeys.inboxConversations() };
  await Promise.all([client.cancelQueries(messages), client.cancelQueries(lists)]);
  patchInboxConversation(client, id, { state, lastMessage: null, lastMessageAt: null });
  client.setQueryData<InfiniteData<CrmMessagesCursorPage, string | null>>(messages.queryKey, (data) =>
    data ? { pages: [{ items: [], hasMore: false, nextCursor: null }], pageParams: [null] } : data);
  void client.invalidateQueries({ ...messages, refetchType: state === "IGNORED" ? "none" : "active" });
  void client.invalidateQueries({ queryKey: telegramCrmKeys.conversationDetail(id) });
  void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxFacets() });
  void client.invalidateQueries({ queryKey: telegramCrmKeys.unread() });
  void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxFolders() });
  if (state === "IGNORED") void client.invalidateQueries({ ...lists, refetchType: "none" });
  else reconcileDeletedInboxHeads(client);
}
