import type { QueryClient } from "@tanstack/react-query";
import type {
  CrmContact,
  CrmContactDetail,
  CrmContactListItem,
  CrmContactsListResult,
  CrmInboxItem,
  CrmInboxListResult,
} from "@telegram-system/shared";
import type { CrmContactsParams } from "./telegram-crm-api";
import { telegramCrmKeys } from "./telegram-crm-query";

function patchPage<T extends { id: string }>(items: T[], id: string, patch: Partial<T>) {
  return items.map((item) => (item.id === id ? { ...item, ...patch } : item));
}

export function patchCrmContactCaches(
  queryClient: QueryClient,
  contact: Partial<CrmContactListItem> & Pick<CrmContact, "id">,
) {
  const lists = queryClient.getQueriesData<CrmContactsListResult>({
    queryKey: telegramCrmKeys.contactLists(),
  });
  for (const [queryKey, current] of lists) {
    if (!current || !current.items.some((item) => item.id === contact.id)) {
      continue;
    }
    const params = queryKey[3] as CrmContactsParams | undefined;
    const leavesFilteredStage = Boolean(
      params?.stage && contact.stage && params.stage !== contact.stage,
    );
    queryClient.setQueryData<CrmContactsListResult>(queryKey, {
      ...current,
      items: leavesFilteredStage
        ? current.items.filter((item) => item.id !== contact.id)
        : patchPage(
            current.items,
            contact.id,
            contact as Partial<CrmContactListItem>,
          ),
      pagination: leavesFilteredStage
        ? paginationAfterRemoval(current.pagination)
        : current.pagination,
    });
  }
  queryClient.setQueryData<CrmContactDetail>(
    telegramCrmKeys.contactDetail(contact.id),
    (current) => (current ? { ...current, ...contact } : current),
  );
}

function paginationAfterRemoval(
  pagination: CrmContactsListResult["pagination"],
) {
  const totalItems = Math.max(0, pagination.totalItems - 1);
  const totalPages = totalItems
    ? Math.ceil(totalItems / pagination.pageSize)
    : 0;
  return {
    ...pagination,
    totalItems,
    totalPages,
    hasNextPage: totalPages > 0 && pagination.page < totalPages,
    hasPreviousPage: totalPages > 0 && pagination.page > 1,
  };
}

export function removeCrmInboxPeer(queryClient: QueryClient, peerId: string) {
  queryClient.setQueriesData<CrmInboxListResult>(
    { queryKey: telegramCrmKeys.inboxLists() },
    (current) => {
      if (!current) return current;
      const items = current.items.filter((item) => item.peer.id !== peerId);
      const removed = current.items.length - items.length;
      return {
        ...current,
        items,
        pagination: {
          ...current.pagination,
          totalItems: Math.max(0, current.pagination.totalItems - removed),
        },
      };
    },
  );
}

export function patchCrmInboxPeer(
  queryClient: QueryClient,
  peerId: string,
  patch: Partial<CrmInboxItem>,
) {
  queryClient.setQueriesData<CrmInboxListResult>(
    { queryKey: telegramCrmKeys.inboxLists() },
    (current) =>
      current
        ? {
            ...current,
            items: current.items.map((item) =>
              item.peer.id === peerId ? { ...item, ...patch } : item,
            ),
          }
        : current,
  );
}

