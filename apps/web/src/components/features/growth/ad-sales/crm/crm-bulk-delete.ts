import type { CrmChatActionResult } from "@telegram-system/shared";
import { chatOperationId, crmChatActionsApi } from "@/lib/features/growth/crm-chat-actions-api";

export type BulkDeleteOutcome = {
  id: string;
  status: "CONFIRMED" | "FAILED";
  state?: NonNullable<CrmChatActionResult["conversationState"]>;
};

/**
 * Removes chats from the CRM one by one through the single-chat API. A failure
 * never rolls back earlier chats; removing a chat twice is harmless, so a
 * failed one is simply asked again.
 */
export async function deleteChatsSequentially(
  ids: string[],
  onDone: (outcome: BulkDeleteOutcome, finished: number) => void,
) {
  const outcomes: BulkDeleteOutcome[] = [];
  for (const id of ids) {
    let outcome: BulkDeleteOutcome = { id, status: "FAILED" };
    try {
      const result = await crmChatActionsApi.deleteHistory(id, { operationId: chatOperationId() });
      if (result.status === "CONFIRMED" && result.conversationState) outcome = { id, status: "CONFIRMED", state: result.conversationState };
    } catch {
      // Reported as failed below.
    }
    outcomes.push(outcome);
    onDone(outcome, outcomes.length);
  }
  return outcomes;
}
