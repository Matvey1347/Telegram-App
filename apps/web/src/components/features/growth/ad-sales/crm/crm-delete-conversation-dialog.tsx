"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button, Modal } from "@/components/ui/primitives";
import type { CrmChatActionResult } from "@telegram-system/shared";
import { chatOperationId, crmChatActionsApi } from "@/lib/features/growth/crm-chat-actions-api";
import { useCrmSalesCopy } from "./crm-sales-copy";

/** Removes the chat from the CRM only and stops its sync; Telegram keeps the correspondence. */
export function CrmDeleteConversationDialog({ id, title, onClose, onConfirmed }: {
  id: string;
  title: string;
  onClose: () => void;
  onConfirmed: (state: NonNullable<CrmChatActionResult["conversationState"]>) => void;
}) {
  const t = useCrmSalesCopy();
  const [failed, setFailed] = useState(false);
  const action = useMutation({
    // Removing twice is harmless, so a lost answer is simply asked again.
    mutationFn: () => crmChatActionsApi.deleteHistory(id, { operationId: chatOperationId() }),
    onMutate: () => setFailed(false),
    onError: () => setFailed(true),
    onSuccess: (result) => {
      if (result.status === "CONFIRMED" && result.conversationState) onConfirmed(result.conversationState);
      else setFailed(true);
    },
  });
  return <Modal open onClose={() => { if (!action.isPending) onClose(); }} title={t("crmThread.deleteConversation")} size="sm" compactTitle loading={action.isPending}
    footer={<div className="flex flex-wrap justify-end gap-2">
      <Button variant="secondary" disabled={action.isPending} onClick={onClose}>{t("common.cancel")}</Button>
      <Button variant="danger" loading={action.isPending} onClick={() => action.mutate()}>{t("crmThread.deleteConversation")}</Button>
    </div>}>
    <p className="text-sm text-neutral-200">
      <strong className="mb-1 block break-words">{title}</strong>
      {t("crmThread.deleteConversationBody")}
    </p>
    {failed && <p role="alert" className="mt-3 text-xs text-rose-300">{t("crmThread.deleteConversationFailed")}</p>}
  </Modal>;
}
