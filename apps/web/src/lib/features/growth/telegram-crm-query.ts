import type {
  CrmConversationListItem,
  CrmConversationsListResult,
} from "@telegram-system/shared";
import type { QueryClient } from "@tanstack/react-query";
import type {
  CrmContactsParams,
  CrmConversationsParams,
  CrmInboxParams,
} from "./telegram-crm-api";
import type { CrmInboxConversationParams } from "./crm-inbox-api";

export const telegramCrmKeys = {
  root: ["telegram-crm"] as const,
  salesWorkflows: () => ["telegram-crm", "sales-workflow"] as const,
  salesWorkflow: (conversationId: string) => ["telegram-crm", "sales-workflow", conversationId] as const,
  purchasesRoot: () => ["telegram-crm", "purchases"] as const,
  purchases: (contactId: string, displayCurrency?: string, view?: "compact") =>
    [...telegramCrmKeys.purchasesRoot(), contactId, ...(displayCurrency ? [displayCurrency] : []), ...(view ? [view] : [])] as const,
  packageSalesContext: () => ["telegram-crm", "package-sales-context"] as const,
  contactTasks: (contactId: string) => ["telegram-ad-sales", "crm-contact", contactId, "tasks"] as const,
  analytics: (displayCurrency?: string) =>
    ["telegram-crm", "analytics", ...(displayCurrency ? [displayCurrency] : [])] as const,
  contactLists: () => ["telegram-crm", "contacts", "list"] as const,
  contactList: (params: CrmContactsParams) =>
    ["telegram-crm", "contacts", "list", params] as const,
  contactPages: () => ["telegram-crm", "contact-pages"] as const,
  contactPageBatch: (params: CrmContactsParams, generation?: string) =>
    [...telegramCrmKeys.contactPages(), params, generation] as const,
  contactDetails: () => ["telegram-crm", "contacts", "detail"] as const,
  contactDetail: (contactId: string) =>
    ["telegram-crm", "contacts", "detail", contactId] as const,
  tags: () => ["telegram-crm", "tags"] as const,
  chatContexts: () => ["telegram-crm", "contacts", "chat-context"] as const,
  chatContext: (contactId: string) =>
    ["telegram-crm", "contacts", "chat-context", contactId] as const,
  inboxLists: () => ["telegram-crm", "inbox", "list"] as const,
  inboxConversations: () => ["telegram-crm", "inbox-conversations"] as const,
  conversationPresence: (id: string) => ["telegram-crm", "conversation-presence", id] as const,
  conversationNotifications: (id: string) => ["telegram-crm", "conversation-notifications", id] as const,
  inboxFacets: () => ["telegram-crm", "inbox-facets"] as const,
  inboxFolders: () => ["telegram-crm", "inbox-folders"] as const,
  blockedChats: () => ["telegram-crm", "blocked-chats"] as const,
  inboxConversationsList: (params: CrmInboxConversationParams) =>
    ["telegram-crm", "inbox-conversations", params] as const,
  inboxList: (params: CrmInboxParams) =>
    ["telegram-crm", "inbox", "list", params] as const,
  conversations: () => ["telegram-crm", "conversations"] as const,
  conversationLists: () =>
    [...telegramCrmKeys.conversations(), "list"] as const,
  conversationList: (params: CrmConversationsParams) =>
    ["telegram-crm", "conversations", "list", params] as const,
  conversationActivity: (conversationId: string) => ["telegram-crm", "conversation-activity", conversationId] as const,
  conversationDetail: (conversationId: string) =>
    [...telegramCrmKeys.conversations(), "detail", conversationId] as const,
  reactionAssets: (workspaceId: string, conversationId: string, fingerprint: string) => ["telegram-crm", "reaction-assets", workspaceId, conversationId, fingerprint] as const,
  chatCapabilities: (conversationId: string) => ["telegram-crm", "chat-capabilities", conversationId] as const,
  recentHistoryCheck: (conversationId: string) => ["telegram-crm", "recent-history-check", conversationId] as const,
  messages: () => ["telegram-crm", "messages"] as const,
  messagesInfinite: (conversationId: string) =>
    [...telegramCrmKeys.messages(), "infinite", conversationId] as const,
  unread: () => ["telegram-crm", "unread"] as const,
  settings: () => ["telegram-crm", "settings"] as const,
  automationStatuses: () => ["telegram-crm", "automations", "status"] as const,
  automationStatus: (contactId: string) =>
    ["telegram-crm", "automations", "status", contactId] as const,
  accountCapabilities: (accountId: string) =>
    ["telegram-crm", "accounts", accountId, "capabilities"] as const,
  accountSyncState: (accountId: string) =>
    ["telegram-crm", "accounts", accountId, "sync-state"] as const,
};

function patchPage<T extends { id: string }>(
  items: T[],
  id: string,
  patch: Partial<T>,
) {
  return items.map((item) => (item.id === id ? { ...item, ...patch } : item));
}

export { patchCrmContactCaches, patchCrmInboxPeer, removeCrmInboxPeer } from "./telegram-crm-contact-cache";

export function patchCrmConversation(
  queryClient: QueryClient,
  conversationId: string,
  patch: Partial<CrmConversationListItem>,
) {
  queryClient.setQueriesData<CrmConversationsListResult>(
    { queryKey: telegramCrmKeys.conversationLists() },
    (current) =>
      current
        ? {
            ...current,
            items: patchPage(current.items, conversationId, patch),
          }
        : current,
  );
  queryClient.setQueryData<CrmConversationListItem>(
    telegramCrmKeys.conversationDetail(conversationId),
    (current) => (current ? { ...current, ...patch } : current),
  );
}

export {
  appendCrmMessage,
  applyCrmReplyMessage,
  changeCrmContactUnread,
  markOptimisticCrmMessageFailed,
  reconcileCrmConversationUnread,
  reconcileCrmMessage,
} from "./telegram-crm-message-cache";
