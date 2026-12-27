"use client";

import { useState } from "react";
import type { ChatActionAnchor } from "@/components/chat/types";
import type { CrmChatActionRequest, CrmMessageListItem } from "@telegram-system/shared";
import { Modal } from "@/components/ui/primitives";
import { CrmEmojiPicker } from "./crm-emoji-panel";
import { CrmForwardRecipients } from "./crm-forward-recipients";
import { useCrmSalesCopy } from "./crm-sales-copy";
import { useUiText } from "@/i18n/ui-text";

export type MessageActionSelection = { kind: Exclude<CrmChatActionRequest["kind"], "EDIT" | "DELETE">; message: CrmMessageListItem; anchor?: ChatActionAnchor };
export function CrmMessageActionDialog({ selection, workspaceId, accountId, pending, blocked, onClose, onExecute }: {
  selection: MessageActionSelection;
  accountId: string;
  workspaceId: string;
  pending: boolean;
  blocked: boolean;
  onClose: () => void;
  onExecute: (body: Omit<CrmChatActionRequest, "operationId">) => Promise<boolean>;
}) {
  const tx = useUiText();
  const { kind, message } = selection;
  const t = useCrmSalesCopy();
  const [failed, setFailed] = useState(false);
  const execute = async (body: Omit<CrmChatActionRequest, "operationId" | "kind" | "messageId">) => {
    setFailed(false);
    const confirmed = await onExecute({ ...body, kind, messageId: message.id });
    if (confirmed || kind === "REACTION") {
      selection.anchor?.element?.focus({ preventScroll: true });
      onClose();
    }
    else setFailed(true);
  };
  const resultMessage = pending && kind === "REACTION"
    ? <p role="status" className="mt-3 text-xs text-amber-300">{t("crmThread.actionPending")}</p>
    : !pending && (failed || blocked)
      ? <p role="alert" className="mt-3 text-xs text-rose-300">{t("crmThread.actionNotConfirmed")}</p>
      : null;
  if (kind === "REACTION") return <div className="flex items-center gap-2 px-3">
    <CrmEmojiPicker reaction anchor={selection.anchor} disabled={pending || blocked} onDismiss={() => { if (!pending) onClose(); }}
      onSelect={(choice) => void execute({ emoji: choice?.documentId ? `custom:${choice.documentId}` : choice?.emoji ?? null })} />
    {resultMessage}
  </div>;
  return <Modal open loading={pending} onClose={onClose} title={tx("Forward message")} size="md">
    {kind === "FORWARD" && <CrmForwardRecipients workspaceId={workspaceId} accountId={accountId}
      sourceId={message.conversationId} disabled={pending || blocked} onSelect={(destinationConversationId) => void execute({ destinationConversationId })} />}
    {resultMessage}
  </Modal>;
}
