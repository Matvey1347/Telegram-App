import type { QueryClient } from "@tanstack/react-query";
import type { CrmInboxConversationItem, CrmInboxTag, CrmManualSalesStatus } from "@telegram-system/shared";
import { findInboxConversation, patchInboxConversation, type CrmInboxData } from "./crm-inbox-cache";
import { patchInboxContactSales, patchInboxDialogStatus } from "./crm-sales-workflow-cache";
import { telegramCrmKeys } from "./telegram-crm-query";

const optimisticFields = ["state", "tags", "manualSalesStatus", "clientStatus", "salesStatusChangedAt", "attentionStatus", "contact"] as const;
export type CrmInboxSnapshot = CrmInboxConversationItem[];

/** Stops in-flight refetches from overwriting an optimistic write and remembers the affected dialogs. */
export async function beginInboxOptimistic(client: QueryClient, conversationId: string, contactId?: string): Promise<CrmInboxSnapshot> {
  await client.cancelQueries({ queryKey: telegramCrmKeys.inboxConversations() });
  const unique = new Map(client.getQueriesData<CrmInboxData>({ queryKey: telegramCrmKeys.inboxConversations() })
    .flatMap(([, data]) => data?.pages.flatMap((page) => page.items) ?? [])
    .filter((item) => item.id === conversationId || (contactId && item.contact?.id === contactId))
    .map((item) => [item.id, item]));
  return [...unique.values()];
}

/** Restores only the fields this write touched (live updates to other fields survive) and refetches the lists. */
export function rollbackInbox(client: QueryClient, snapshot: CrmInboxSnapshot | undefined) {
  for (const previous of snapshot ?? []) {
    patchInboxConversation(client, previous.id, Object.fromEntries(optimisticFields.map((field) => [field, previous[field]])));
  }
  void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxConversations() });
}

/** Applies a manual status to the dialog (and its contact's other dialogs) from already loaded data. */
export function applyOptimisticStatus(client: QueryClient, conversationId: string, contactId: string | undefined,
  manualSalesStatus: CrmManualSalesStatus | null) {
  const known = findInboxConversation(client, conversationId);
  if (!known) return;
  if (contactId && patchInboxContactSales(client, contactId, { manualSalesStatus, salesStatusChangedAt: new Date().toISOString() })) return;
  patchInboxDialogStatus(client, known, manualSalesStatus);
}

/** Replaces the dialog's editable tags; tags assigned automatically stay on the row. */
export function applyOptimisticTags(client: QueryClient, conversationId: string, editable: CrmInboxTag[], editableIds: ReadonlySet<string>) {
  const kept = (findInboxConversation(client, conversationId)?.tags ?? []).filter((tag) => !editableIds.has(tag.id));
  patchInboxConversation(client, conversationId, { tags: [...editable, ...kept] });
}
