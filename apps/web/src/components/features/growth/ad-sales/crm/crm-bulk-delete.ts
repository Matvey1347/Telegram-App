import type { CrmChatActionResult } from "@telegram-system/shared";
import { getCrmChatPresence } from "@/lib/features/growth/crm-inbox-api";
import { chatOperationId, chatRequestFailure, crmChatActionsApi } from "@/lib/features/growth/crm-chat-actions-api";

export type BulkDeleteOutcome = {
  id: string;
  status: "CONFIRMED" | "UNKNOWN" | "FAILED";
  /** Kept for UNKNOWN so a retry identifies the earlier operation instead of starting a new one. */
  operationId?: string;
  state?: NonNullable<CrmChatActionResult["conversationState"]>;
};

const fromResult = (id: string, operationId: string, result: CrmChatActionResult): BulkDeleteOutcome =>
  result.status === "CONFIRMED" && result.conversationState
    ? { id, status: "CONFIRMED", state: result.conversationState }
    : result.status === "FAILED" ? { id, status: "FAILED" } : { id, status: "UNKNOWN", operationId };

/**
 * Deletes chats one by one through the single-chat API. A failure never rolls
 * back earlier chats. A target that carries an `operationId` (an earlier UNKNOWN)
 * is only checked, never deleted again; the chat type is resolved per chat so
 * "for everyone" applies to people only.
 */
export async function deleteChatsSequentially(
  targets: Array<{ id: string; operationId?: string }>,
  forEveryone: boolean,
  onDone: (outcome: BulkDeleteOutcome, finished: number) => void,
) {
  const outcomes: BulkDeleteOutcome[] = [];
  for (const { id, operationId: known } of targets) {
    let outcome: BulkDeleteOutcome;
    if (known) {
      try {
        outcome = fromResult(id, known, await crmChatActionsApi.checkHistoryDeletion(id, known));
      } catch {
        outcome = { id, status: "UNKNOWN", operationId: known };
      }
    } else {
      try {
        const { peerKind } = await getCrmChatPresence(id);
        if (!peerKind) outcome = { id, status: "FAILED" };
        else {
          const operationId = chatOperationId();
          try {
            outcome = fromResult(id, operationId, await crmChatActionsApi.deleteHistory(id, { operationId, revoke: forEveryone && peerKind === "PERSON" }));
          } catch (error) {
            outcome = chatRequestFailure(error).status === "FAILED" ? { id, status: "FAILED" } : { id, status: "UNKNOWN", operationId };
          }
        }
      } catch {
        outcome = { id, status: "FAILED" };
      }
    }
    outcomes.push(outcome);
    onDone(outcome, outcomes.length);
  }
  return outcomes;
}
