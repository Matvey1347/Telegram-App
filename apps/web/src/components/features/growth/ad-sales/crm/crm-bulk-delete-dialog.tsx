"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Checkbox, Modal } from "@/components/ui/primitives";
import { reconcileDeletedConversation } from "@/lib/features/growth/crm-chat-cache";
import { deleteChatsSequentially, type BulkDeleteOutcome } from "./crm-bulk-delete";
import { useCrmSalesCopy } from "./crm-sales-copy";

export function CrmBulkDeleteDialog({ chats, onClose, onFinished }: {
  chats: Array<{ id: string; title: string }>;
  onClose: () => void;
  /** Ids confirmed deleted, so the caller can leave the selection mode. */
  onFinished: (confirmedIds: string[]) => void;
}) {
  const t = useCrmSalesCopy();
  const client = useQueryClient();
  const [forEveryone, setForEveryone] = useState(true);
  const [finishedCount, setFinishedCount] = useState<number | null>(null);
  const [outcomes, setOutcomes] = useState<BulkDeleteOutcome[] | null>(null);
  const running = finishedCount !== null && !outcomes;
  const problems = outcomes?.filter((outcome) => outcome.status !== "CONFIRMED") ?? [];
  const titleOf = (id: string) => chats.find((chat) => chat.id === id)?.title ?? id;
  const start = async () => {
    setFinishedCount(0);
    const done = await deleteChatsSequentially(chats.map((chat) => chat.id), forEveryone, (outcome, finished) => {
      setFinishedCount(finished);
      if (outcome.state) void reconcileDeletedConversation(client, outcome.id, outcome.state);
    });
    setOutcomes(done);
    onFinished(done.filter((outcome) => outcome.status === "CONFIRMED").map((outcome) => outcome.id));
  };
  const finished = Boolean(outcomes);
  return <Modal open onClose={() => { if (!running) onClose(); }} title={t("crmInbox.bulk.deleteTitle", { count: chats.length })} size="sm" loading={running}
    footer={finished
      ? <Button variant="secondary" onClick={onClose}>{t("crmInbox.bulk.close")}</Button>
      : <Button variant="danger" loading={running} onClick={() => void start()}>{t("crmInbox.bulk.deleteConfirm", { count: chats.length })}</Button>}>
    {!finished && <p className="mb-4 text-sm text-neutral-200">{t("crmThread.deleteConversationBody")}</p>}
    {!finished && <label className="mb-4 flex items-center gap-2 text-sm">
      <Checkbox checked={forEveryone} onChange={(event) => setForEveryone(event.target.checked)} disabled={running} />
      {t("crmThread.deleteConversationForEveryone")}
    </label>}
    {finishedCount !== null && <p role="status" className="mb-3 text-sm text-neutral-300">{t("crmInbox.bulk.progress", { done: finishedCount, count: chats.length })}</p>}
    {finished && problems.length > 0 && <div role="alert" className="mb-3 space-y-1 text-xs">
      <p className="text-amber-300">{t("crmInbox.bulk.partial", { failed: problems.length })}</p>
      <ul className="list-disc ps-4">{problems.map((outcome) => <li key={outcome.id} className={outcome.status === "FAILED" ? "text-rose-300" : "text-amber-300"}>
        <span className="break-words">{titleOf(outcome.id)}</span> · {t(outcome.status === "FAILED" ? "crmInbox.bulk.failed" : "crmInbox.bulk.unknown")}
      </li>)}</ul>
    </div>}
    {finished && problems.length === 0 && <p role="status" className="mb-3 text-sm text-emerald-300">{t("crmThread.conversationDeleted")}</p>}
  </Modal>;
}
