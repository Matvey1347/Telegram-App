import type { CrmChatActionResult } from "@telegram-system/shared";
import { getCrmChatPresence } from "@/lib/features/growth/crm-inbox-api";
import { chatOperationId, chatRequestFailure, crmChatActionsApi } from "@/lib/features/growth/crm-chat-actions-api";

export type BulkDeleteOutcome = {
  id: string;
  status: "CONFIRMED" | "UNKNOWN" | "FAILED";
  state?: NonNullable<CrmChatActionResult["conversationState"]>;
};

/**
 * Deletes chats one by one through the single-chat API. A failure never rolls
 * back earlier chats; each chat reports CONFIRMED, UNKNOWN or FAILED. The chat
 * type is resolved per chat, so "for everyone" only applies to people.
 */
export async function deleteChatsSequentially(
  ids: string[],
  forEveryone: boolean,
  onDone: (outcome: BulkDeleteOutcome, finished: number) => void,
) {
  const outcomes: BulkDeleteOutcome[] = [];
  for (const id of ids) {
    let outcome: BulkDeleteOutcome;
    try {
      const { peerKind } = await getCrmChatPresence(id);
      if (!peerKind) outcome = { id, status: "FAILED" };
      else {
        const operationId = chatOperationId();
        try {
          const result = await crmChatActionsApi.deleteHistory(id, { operationId, revoke: forEveryone && peerKind === "PERSON" });
          outcome = result.status === "CONFIRMED" && result.conversationState
            ? { id, status: "CONFIRMED", state: result.conversationState }
            : { id, status: result.status === "FAILED" ? "FAILED" : "UNKNOWN" };
        } catch (error) {
          outcome = { id, status: chatRequestFailure(error).status };
        }
      }
    } catch {
      outcome = { id, status: "FAILED" };
    }
    outcomes.push(outcome);
    onDone(outcome, outcomes.length);
  }
  return outcomes;
}
