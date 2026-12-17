"use client";

import { useState } from "react";
import type { ChatActionAnchor } from "@/components/chat/types";
import type { CrmChatActionRequest, CrmChatCapabilities, CrmMessageListItem } from "@telegram-system/shared";
import { Button, Checkbox, Modal } from "@/components/ui/primitives";
import { CrmEmojiPicker } from "./crm-emoji-panel";
import { CrmForwardRecipients } from "./crm-forward-recipients";
import { useCrmSalesCopy } from "./crm-sales-copy";

export type MessageActionSelection = { kind: Exclude<CrmChatActionRequest["kind"], "EDIT">; message: CrmMessageListItem; anchor?: ChatActionAnchor };
export function CrmMessageActionDialog({ selection, workspaceId, accountId, capabilities, pending, blocked, onClose, onExecute }: {
  selection: MessageActionSelection;
  accountId: string;
  workspaceId: string;
  capabilities?: CrmChatCapabilities;
  pending: boolean;
  blocked: boolean;
  onClose: () => void;
  onExecute: (body: Omit<CrmChatActionRequest, "operationId">) => Promise<boolean>;
}) {
  const { kind, message } = selection;
  const t = useCrmSalesCopy();
  const [revoke, setRevoke] = useState(true);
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
  const title = kind === "DELETE" ? "Delete message" : "Forward message";
  return <Modal open loading={pending} onClose={onClose} title={title} size="md"
    footer={kind === "DELETE" ? <Button loading={pending} disabled={blocked} onClick={() => void execute({ revoke: !!capabilities?.canDeleteForEveryone && revoke })}>Confirm deletion</Button> : undefined}>
    {kind === "DELETE" ? <>
      <p className="mb-4 text-sm text-neutral-200">Delete this message? This action cannot be undone. Removal for everyone is shown only after Telegram confirms it.</p>
      {capabilities?.canDeleteForEveryone ? <label className="mb-4 flex items-center gap-2 text-sm"><Checkbox checked={revoke} onChange={(event) => setRevoke(event.target.checked)} disabled={blocked} />Delete for everyone</label> : <p className="mb-4 text-xs text-neutral-400">Delete for me only.</p>}
    </> : null}
    {kind === "FORWARD" && <CrmForwardRecipients workspaceId={workspaceId} accountId={accountId}
      sourceId={message.conversationId} disabled={pending || blocked} onSelect={(destinationConversationId) => void execute({ destinationConversationId })} />}
    {resultMessage}
  </Modal>;
}
