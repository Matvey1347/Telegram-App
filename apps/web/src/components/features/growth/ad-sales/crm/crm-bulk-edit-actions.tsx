"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { CrmInboxConversationItem, CrmInboxTag } from "@telegram-system/shared";
import { Archive, ArchiveRestore, ArrowRightLeft, Tag } from "lucide-react";
import { ActionMenu, ActionMenuItem } from "@/components/ui/action-menu";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { useCrmStatusColumns } from "./use-crm-status-columns";
import { applyToChats, bulkAddTag, bulkArchive, bulkStatus, crmBulkStatuses } from "./crm-bulk-apply";
import { useUiText } from "@/i18n/ui-text";
import { useCrmSalesCopy } from "./crm-sales-copy";
import { CrmTagIcon, crmTagDisplayName } from "./crm-tag-presentation";

const button = "inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-medium text-blue-300 hover:bg-neutral-800 disabled:opacity-50";
const menu = "absolute bottom-11 left-0 z-50 max-h-[60dvh] w-60 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg border border-neutral-700 bg-neutral-950 p-1.5 shadow-2xl";

/** Status, tag and archive for every chosen chat of the list edit mode. */
export function CrmBulkEditActions({ chats, archived, tags, onApplied, onBusy }: {
  chats: CrmInboxConversationItem[];
  /** The Archive is open: chats return from it and have no status to move. */
  archived: boolean;
  tags: CrmInboxTag[];
  /** The chats that took the change; the failed ones stay chosen. */
  onApplied: (ids: string[]) => void;
  onBusy: (busy: boolean) => void;
}) {
  const t = useCrmSalesCopy();
  const tx = useUiText();
  const client = useQueryClient();
  const columns = useCrmStatusColumns();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(0);
  const apply = async (run: (chat: CrmInboxConversationItem) => Promise<unknown>) => {
    setBusy(true);
    onBusy(true);
    const done = await applyToChats(chats, run);
    setFailed(chats.length - done.length);
    setBusy(false);
    onBusy(false);
    for (const key of [telegramCrmKeys.inboxConversations(), telegramCrmKeys.inboxFacets()]) void client.invalidateQueries({ queryKey: key });
    if (done.length) onApplied(done.map(({ id }) => id));
  };
  const disabled = busy || chats.length === 0;
  return <>
    {!archived && <ActionMenu label={t("crmInbox.bulk.status")} triggerClassName={button} menuClassName={menu}
      trigger={<><ArrowRightLeft size={16} aria-hidden />{t("crmInbox.bulk.status")}</>}>
      {crmBulkStatuses.filter(({ key }) => columns.some((column) => column.key === key)).map(({ key, manualStatus, Icon, iconClass }) => <ActionMenuItem key={key} icon={<Icon size={16} className={iconClass} />}
        disabled={disabled} onClick={() => void apply(bulkStatus(manualStatus))}>{t(`crmClients.status.${key}`)}</ActionMenuItem>)}
    </ActionMenu>}
    <ActionMenu label={t("crmInbox.bulk.tag")} triggerClassName={button} menuClassName={menu}
      trigger={<><Tag size={16} aria-hidden />{t("crmInbox.bulk.tag")}</>}>
      {tags.length ? tags.map((tag) => <ActionMenuItem key={tag.id} icon={<CrmTagIcon tag={tag} />}
        disabled={disabled} onClick={() => void apply(bulkAddTag(tag.id))}>{crmTagDisplayName(tag, tx)}</ActionMenuItem>)
        : <p className="px-2.5 py-2 text-sm text-neutral-400">{t("crmClients.tags.empty")}</p>}
    </ActionMenu>
    <button type="button" className={button} disabled={disabled} onClick={() => void apply(bulkArchive(!archived))}>
      {archived ? <ArchiveRestore size={16} aria-hidden /> : <Archive size={16} aria-hidden />}
      {t(archived ? "crmInbox.swipe.restore" : "crmInbox.swipe.archive")}
    </button>
    {failed > 0 && <p role="alert" className="basis-full text-xs text-rose-300">{t("crmInbox.bulk.applyFailed", { count: failed })}</p>}
  </>;
}
