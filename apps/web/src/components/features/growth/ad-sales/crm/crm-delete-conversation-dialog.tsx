"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button, Checkbox, Modal } from "@/components/ui/primitives";
import type { CrmChatActionResult } from "@telegram-system/shared";
import { chatOperationId, chatRequestFailure, crmChatActionsApi } from "@/lib/features/growth/crm-chat-actions-api";
import { useCrmConversationPresence } from "./use-crm-conversation-activity";
import { useCrmSalesCopy } from "./crm-sales-copy";

export function CrmDeleteConversationDialog({ id, title, onClose, onConfirmed }: {
  id: string;
  title: string;
  onClose: () => void;
  onConfirmed: (state: NonNullable<CrmChatActionResult["conversationState"]>) => void;
}) {
  const t = useCrmSalesCopy();
  const [deleteForEveryone, setDeleteForEveryone] = useState(true);
  const profile = useCrmConversationPresence(id);
  const peerKind = profile.data?.peerKind;
  const revoke = peerKind === "PERSON" && deleteForEveryone;
  const [receipt, setReceipt] = useState<CrmChatActionResult>();
  const checkId = receipt?.status === "UNKNOWN" ? receipt.operationId : undefined;
  const action = useMutation({
    mutationFn: async () => {
      const operationId = checkId ?? chatOperationId();
      try {
        return checkId ? await crmChatActionsApi.checkHistoryDeletion(id, checkId)
          : await crmChatActionsApi.deleteHistory(id, { operationId, revoke });
      } catch (error) {
        const result = chatRequestFailure(error);
        return { ...result, status: checkId ? "UNKNOWN" as const : result.status, operationId, conversationId: id };
      }
    },
    onSuccess: (result) => {
      if (result.status === "CONFIRMED" && result.conversationState) onConfirmed(result.conversationState);
      else setReceipt(result);
    },
  });
  return <Modal open onClose={() => { if (!action.isPending) onClose(); }} title={t("crmThread.deleteConversation")} size="sm">
    <p className="mb-4 text-sm text-neutral-200">
      <strong className="block break-words">{title}</strong>
      {t("crmThread.deleteConversationBody")}
    </p>
    {peerKind === "PERSON" && <label className="mb-4 flex items-center gap-2 text-sm">
      <Checkbox checked={deleteForEveryone} onChange={(event) => setDeleteForEveryone(event.target.checked)} disabled={action.isPending || Boolean(checkId)} />
      {t("crmThread.deleteConversationForEveryone")}
    </label>}
    {!peerKind && !checkId && (profile.isFetching
      ? <p role="status" className="mb-3 text-xs text-neutral-400">{t("crmThread.checkingPeerKind")}</p>
      : <div className="mb-3 flex flex-wrap items-center gap-2">
        <p role="alert" className="text-xs text-rose-300">{t("crmThread.peerKindUnavailable")}</p>
        <Button variant="secondary" onClick={() => void profile.refetch()}>{t("crmThread.retryPeerKind")}</Button>
      </div>)}
    {action.isPending && <p role="status" className="mb-3 text-xs text-neutral-400">{t("crmThread.actionPending")}</p>}
    {receipt?.status === "UNKNOWN" && <p role="alert" className="mb-3 text-xs text-amber-300">{t("crmThread.deleteConversationUnknown")}</p>}
    {receipt?.status === "FAILED" && <p role="alert" className="mb-3 text-xs text-rose-300">{t("crmThread.deleteConversationFailed")}</p>}
    <Button variant={checkId ? "secondary" : "danger"} disabled={action.isPending || (!peerKind && !checkId)} onClick={() => action.mutate()}>
      {t(checkId ? "crmThread.checkConversationDeletion" : "crmThread.deleteConversation")}
    </Button>
  </Modal>;
}
