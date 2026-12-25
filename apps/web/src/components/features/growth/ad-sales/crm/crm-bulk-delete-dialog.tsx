"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Modal } from "@/components/ui/primitives";
import { reconcileDeletedConversation } from "@/lib/features/growth/crm-chat-cache";
import { deleteChatsSequentially, type BulkDeleteOutcome } from "./crm-bulk-delete";
import { useCrmSalesCopy } from "./crm-sales-copy";

export function CrmBulkDeleteDialog({ chats, onClose, onFinished }: {
  /** `hidden` chats are chosen but not in the open list, so they are named before the deletion. */
  chats: Array<{ id: string; title: string; hidden?: boolean }>;
  onClose: () => void;
  /** Ids confirmed deleted, so the caller can leave the selection mode. */
  onFinished: (confirmedIds: string[]) => void;
}) {
  const t = useCrmSalesCopy();
  const client = useQueryClient();
  const [finishedCount, setFinishedCount] = useState<number | null>(null);
  const [outcomes, setOutcomes] = useState<BulkDeleteOutcome[] | null>(null);
  const [running, setRunning] = useState(false);
  const [total, setTotal] = useState(chats.length);
  const problems = outcomes?.filter((outcome) => outcome.status !== "CONFIRMED") ?? [];
  const titleOf = (id: string) => chats.find((chat) => chat.id === id)?.title ?? id;
  /** First run covers every chat; a retry covers only the unconfirmed ones. */
  const start = async () => {
    const targets = (outcomes ? problems : chats).map(({ id }) => id);
    const previous = outcomes?.filter((outcome) => outcome.status === "CONFIRMED") ?? [];
    setRunning(true);
    setTotal(targets.length);
    setFinishedCount(0);
    const done = await deleteChatsSequentially(targets, (outcome, finished) => {
      setFinishedCount(finished);
      if (outcome.state) void reconcileDeletedConversation(client, outcome.id, outcome.state);
    });
    const all = [...previous, ...done];
    setOutcomes(all);
    setRunning(false);
    onFinished(all.filter((outcome) => outcome.status === "CONFIRMED").map((outcome) => outcome.id));
  };
  const finished = Boolean(outcomes);
  const hidden = chats.filter((chat) => chat.hidden);
  return <Modal open onClose={() => { if (!running) onClose(); }} title={t("crmInbox.bulk.deleteTitle", { count: chats.length })} size="sm" loading={running}
    footer={finished
      ? <div className="flex gap-2">
        {problems.length > 0 && <Button variant="danger" loading={running} onClick={() => void start()}>{t("crmInbox.bulk.retry", { count: problems.length })}</Button>}
        <Button variant="secondary" disabled={running} onClick={onClose}>{t("crmInbox.bulk.close")}</Button>
      </div>
      : <Button variant="danger" loading={running} onClick={() => void start()}>{t("crmInbox.bulk.deleteConfirm", { count: chats.length })}</Button>}>
    {!finished && <p className="mb-4 text-sm text-neutral-200">{t("crmThread.deleteConversationBody")}</p>}
    {!finished && hidden.length > 0 && <div className="mb-4 text-sm">
      <p className="text-amber-300">{t("crmInbox.bulk.deleteHidden")}</p>
      <ul aria-label={t("crmInbox.bulk.deleteHidden")} className="max-h-40 list-disc overflow-y-auto ps-4">{hidden.map((chat) => <li key={chat.id} className="break-words">{chat.title}</li>)}</ul>
    </div>}
    {finishedCount !== null && <p role="status" className="mb-3 text-sm text-neutral-300">{t("crmInbox.bulk.progress", { done: finishedCount, count: total })}</p>}
    {finished && problems.length > 0 && <div role="alert" className="mb-3 space-y-1 text-xs">
      <p className="text-amber-300">{t("crmInbox.bulk.partial", { failed: problems.length })}</p>
      <ul className="list-disc ps-4">{problems.map((outcome) => <li key={outcome.id} className="text-rose-300">
        <span className="break-words">{titleOf(outcome.id)}</span> · {t("crmInbox.bulk.failed")}
      </li>)}</ul>
    </div>}
    {finished && problems.length === 0 && <p role="status" className="mb-3 text-sm text-emerald-300">{t("crmThread.conversationDeleted")}</p>}
  </Modal>;
}
