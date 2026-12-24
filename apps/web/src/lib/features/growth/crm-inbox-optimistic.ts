import type { QueryClient } from "@tanstack/react-query";
import type { CrmInboxConversationItem, CrmInboxTag, CrmManualSalesStatus } from "@telegram-system/shared";
import { findInboxConversation, patchInboxConversation, type CrmInboxData } from "./crm-inbox-cache";
import { patchInboxContactSales, patchInboxDialogStatus } from "./crm-sales-workflow-cache";
import { telegramCrmKeys } from "./telegram-crm-query";

/** Each write restores only the fields it changed, so overlapping writes and live events survive a rollback. */
export const statusFields = ["manualSalesStatus", "clientStatus", "salesStatusChangedAt", "attentionStatus", "contact"] as const;
export const tagFields = ["tags"] as const;
export const archiveFields = ["state"] as const;
type OptimisticField = keyof CrmInboxConversationItem;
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
export function rollbackInbox(client: QueryClient, snapshot: CrmInboxSnapshot | undefined, fields: readonly OptimisticField[]) {
  for (const previous of snapshot ?? []) {
    const patch = Object.fromEntries(fields.map((field) => [field, previous[field]]));
    // An archive move may remove the dialog from every loaded list.
    patchInboxConversation(client, previous.id, patch, fields.includes("state") ? previous : undefined);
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
