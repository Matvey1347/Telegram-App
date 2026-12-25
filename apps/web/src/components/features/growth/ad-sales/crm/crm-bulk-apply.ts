import { CRM_BOARD_MANUAL_STATUSES, type CrmBoardManualStatus, type CrmBoardStatus, type CrmInboxConversationItem } from "@telegram-system/shared";
import type { LucideIcon } from "lucide-react";
import { setCrmConversationArchive, setCrmConversationTags } from "@/lib/features/growth/crm-inbox-api";
import { crmSalesWorkflowApi } from "@/lib/features/growth/crm-sales-workflow-api";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { crmStatusColumns } from "./crm-status-presentation";

type BulkStatus = { key: CrmBoardStatus; manualStatus: CrmBoardManualStatus | null; Icon: LucideIcon; iconClass: string };

/** Statuses a person can put a chat into; the rest are set by the system. */
export const crmBulkStatuses = crmStatusColumns.flatMap<BulkStatus>(({ key, Icon, iconClass }) => key === "UNCLASSIFIED"
  ? [{ key, manualStatus: null, Icon, iconClass }]
  : (CRM_BOARD_MANUAL_STATUSES as readonly string[]).includes(key) ? [{ key, manualStatus: key as CrmBoardManualStatus, Icon, iconClass }] : []);

/** Runs one single-chat request per chat, in order; a failure never undoes or stops the others. Returns how many failed. */
export async function applyToChats<T>(chats: T[], run: (chat: T) => Promise<unknown>) {
  let failed = 0;
  for (const chat of chats) {
    try { await run(chat); } catch { failed += 1; }
  }
  return failed;
}

export const bulkArchive = (archived: boolean) => ({ id }: CrmInboxConversationItem) => setCrmConversationArchive(id, archived);

export const bulkStatus = (manualStatus: CrmBoardManualStatus | null) => ({ id }: CrmInboxConversationItem) => crmSalesWorkflowApi.setStatus(id, { manualStatus });

/** Adds one tag and keeps the ones already there: a client's tags live on the client, a bare dialog's on the dialog. */
export const bulkAddTag = (tagId: string) => async ({ id, contact, tags }: CrmInboxConversationItem) => {
  if (!contact) return setCrmConversationTags(id, [...new Set([...(tags ?? []).map((tag) => tag.id), tagId])]);
  const current = (await telegramCrmApi.getContact(contact.id)).tags.filter((tag) => tag.assignmentMode === "MANUAL");
  return telegramCrmApi.setContactTags(contact.id, [...new Set([...current.map((tag) => tag.id), tagId])]);
};
