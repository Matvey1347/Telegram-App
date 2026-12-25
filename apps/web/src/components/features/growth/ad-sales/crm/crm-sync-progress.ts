import type { CrmRealtimeEvent } from "@telegram-system/shared";
import type { AppProgress } from "@/providers/toast-provider";
import type { UiText } from "@/i18n/ui-text";
import { interpolateTranslation } from "@/i18n/types";

type SyncProgressEvent = Extract<CrmRealtimeEvent, { type: "sync.progress" }>;

export function crmSyncProgress(event: SyncProgressEvent, tx: UiText = (text, values) => interpolateTranslation(text, values)): AppProgress {
  const completed = event.phase === "COMPLETED" || event.phase === "FAILED";
  return {
    id: `telegram-crm-sync:${event.accountId}`,
    title: tx("Telegram CRM sync"),
    current: event.total > 0 ? event.current : undefined,
    total: event.total > 0 ? event.total : undefined,
    completed,
    successCount: event.phase === "COMPLETED" ? 1 : 0,
    failedCount: event.phase === "FAILED" ? 1 : 0,
    message:
      event.phase === "FAILED"
        ? tx("CRM synchronization failed. You can safely retry it.")
        : completed
          ? tx("Completed: {conversations} conversations, {messages} messages.", { conversations: event.importedConversations, messages: event.importedMessages })
          : tx("Scanned {dialogs} dialogs · imported {conversations} conversations and {messages} messages.", { dialogs: event.scannedDialogs, conversations: event.importedConversations, messages: event.importedMessages }),
    iconEmoji: "🔄",
  };
}
