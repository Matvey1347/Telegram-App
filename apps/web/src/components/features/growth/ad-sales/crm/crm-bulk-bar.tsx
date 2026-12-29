"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCheck, Trash2 } from "lucide-react";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { useCrmSalesCopy } from "./crm-sales-copy";

/** Bottom action bar of the chat list edit mode. `readTargets` are the ids Read applies to. */
export function CrmBulkBar({ selectedCount, readTargets, canDelete, onDelete, locked = false, children }: {
  selectedCount: number;
  readTargets: string[];
  canDelete: boolean;
  onDelete: () => void;
  /** Another bulk request is running. */
  locked?: boolean;
  /** More actions for the chosen chats, between Read and Delete. */
  children?: React.ReactNode;
}) {
  const t = useCrmSalesCopy();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(0);
  const markRead = async () => {
    setBusy(true);
    let errors = 0;
    for (const id of readTargets) {
      try { await telegramCrmApi.markConversationRead(id); } catch { errors += 1; }
    }
    setFailed(errors);
    setBusy(false);
    for (const key of [telegramCrmKeys.inboxConversations(), telegramCrmKeys.unread(), telegramCrmKeys.inboxFacets()]) {
      void client.invalidateQueries({ queryKey: key });
    }
  };
  const button = "inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-medium disabled:opacity-50";
  return <div className={`flex shrink-0 flex-wrap items-center justify-between ${children ? "gap-x-1 gap-y-2" : "gap-2"} border-t border-neutral-800 px-3 py-2`}>
    <button type="button" className={`${button} text-blue-300 hover:bg-neutral-800`} disabled={busy || locked || readTargets.length === 0} onClick={() => void markRead()}>
      <CheckCheck size={16} aria-hidden />{t(selectedCount ? "crmInbox.bulk.read" : "crmInbox.bulk.readAll")}
    </button>
    {children}
    {failed > 0 && <p role="alert" className="basis-full text-xs text-rose-300">{t("crmInbox.bulk.readFailed", { count: failed })}</p>}
    {canDelete && <button type="button" className={`${button} text-rose-400 hover:bg-rose-950/40`} disabled={busy || locked || selectedCount === 0} onClick={onDelete}>
      <Trash2 size={16} aria-hidden />{t("crmInbox.bulk.delete", { count: selectedCount })}
    </button>}
  </div>;
}
