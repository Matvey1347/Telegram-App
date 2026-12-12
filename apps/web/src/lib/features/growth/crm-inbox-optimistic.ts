import type { QueryClient } from "@tanstack/react-query";
import type { CrmInboxTag, CrmManualSalesStatus } from "@telegram-system/shared";
import { findInboxConversation, patchInboxConversation, type CrmInboxData } from "./crm-inbox-cache";
import { patchInboxContactSales, patchInboxDialogStatus } from "./crm-sales-workflow-cache";
import { telegramCrmKeys } from "./telegram-crm-query";

export type CrmInboxSnapshot = Array<[readonly unknown[], CrmInboxData | undefined]>;

/** Stops in-flight list refetches from overwriting an optimistic write, then remembers every cached list. */
export async function beginInboxOptimistic(client: QueryClient): Promise<CrmInboxSnapshot> {
  await client.cancelQueries({ queryKey: telegramCrmKeys.inboxConversations() });
  return client.getQueriesData<CrmInboxData>({ queryKey: telegramCrmKeys.inboxConversations() });
}

export function rollbackInbox(client: QueryClient, snapshot: CrmInboxSnapshot | undefined) {
  for (const [key, data] of snapshot ?? []) client.setQueryData(key, data);
}

/** Applies a manual status to the dialog (and its contact's other dialogs) from already loaded data. */
export function applyOptimisticStatus(client: QueryClient, conversationId: string, contactId: string | undefined,
  manualSalesStatus: CrmManualSalesStatus | null) {
  const known = findInboxConversation(client, conversationId);
  if (!known) return;
  if (contactId && patchInboxContactSales(client, contactId, { manualSalesStatus, salesStatusChangedAt: new Date().toISOString() })) return;
  patchInboxDialogStatus(client, known, manualSalesStatus);
}

export function applyOptimisticTags(client: QueryClient, conversationId: string, tags: CrmInboxTag[]) {
  patchInboxConversation(client, conversationId, { tags });
}
