import { CRM_BOARD_MANUAL_STATUSES, type CrmBoardManualStatus, type CrmBoardStatus, type CrmInboxConversationItem } from "@telegram-system/shared";
import type { LucideIcon } from "lucide-react";
import { addCrmConversationTags, setCrmConversationArchive } from "@/lib/features/growth/crm-inbox-api";
import { crmSalesWorkflowApi } from "@/lib/features/growth/crm-sales-workflow-api";
import { crmStatusColumns } from "./crm-status-presentation";

type BulkStatus = { key: CrmBoardStatus; manualStatus: CrmBoardManualStatus | null; Icon: LucideIcon; iconClass: string };

/** Statuses a person can put a chat into; the rest are set by the system. */
export const crmBulkStatuses = crmStatusColumns.flatMap<BulkStatus>(({ key, Icon, iconClass }) => key === "UNCLASSIFIED"
  ? [{ key, manualStatus: null, Icon, iconClass }]
  : (CRM_BOARD_MANUAL_STATUSES as readonly string[]).includes(key) ? [{ key, manualStatus: key as CrmBoardManualStatus, Icon, iconClass }] : []);

/** Runs one single-chat request per chat, in order; a failure never undoes or stops the others. Returns the chats that succeeded. */
export async function applyToChats<T>(chats: T[], run: (chat: T) => Promise<unknown>) {
  const done: T[] = [];
  for (const chat of chats) {
    try { await run(chat); done.push(chat); } catch { /* counted by the caller */ }
  }
  return done;
}

export const bulkArchive = (archived: boolean) => ({ id }: CrmInboxConversationItem) => setCrmConversationArchive(id, archived);

export const bulkStatus = (manualStatus: CrmBoardManualStatus | null) => ({ id }: CrmInboxConversationItem) => crmSalesWorkflowApi.setStatus(id, { manualStatus });

/** Adds one tag on the server, so tags the list has not seen yet are never written over. */
export const bulkAddTag = (tagId: string) => ({ id }: CrmInboxConversationItem) => addCrmConversationTags(id, [tagId]);
