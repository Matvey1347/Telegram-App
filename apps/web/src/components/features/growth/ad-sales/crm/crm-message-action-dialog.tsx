"use client";

import { useState } from "react";
import type { CrmChatActionRequest, CrmChatCapabilities, CrmMessageListItem } from "@telegram-system/shared";
import { Button, Modal } from "@/components/ui/primitives";
import { TelegramTextEditor } from "@/components/features/telegram/telegram/telegram-text-editor";
import { CrmEmojiPicker, renderCrmEditorEmojiPicker } from "./crm-emoji-panel";
import { CrmForwardRecipients } from "./crm-forward-recipients";
import { messageEditorMarkup } from "./crm-chat-entities";
import { useCrmSalesCopy } from "./crm-sales-copy";

export type MessageActionSelection = { kind: CrmChatActionRequest["kind"]; message: CrmMessageListItem };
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
  const [text, setText] = useState(message.origin === "MANUAL" && !message.contentMetadata?.telegramText && !message.contentMetadata?.entities ? message.text ?? "" : messageEditorMarkup(message.text ?? "", message.contentMetadata?.entities));
  const [revoke, setRevoke] = useState(false);
  const [failed, setFailed] = useState(false);
  const execute = async (body: Omit<CrmChatActionRequest, "operationId" | "kind" | "messageId">) => {
    setFailed(false);
    if (await onExecute({ ...body, kind, messageId: message.id })) onClose();
    else setFailed(true);
  };
  const resultMessage = pending
    ? <p role="status" className="mt-3 text-xs text-amber-300">{t("crmThread.actionPending")}</p>
    : failed || blocked
      ? <p role="alert" className="mt-3 text-xs text-rose-300">{t("crmThread.actionNotConfirmed")}</p>
      : null;
  if (kind === "REACTION") return <div className="flex items-center gap-2 px-3">
    <CrmEmojiPicker reaction disabled={pending || blocked} onDismiss={() => { if (!pending) onClose(); }}
      onSelect={(choice) => void execute({ emoji: choice?.documentId ? `custom:${choice.documentId}` : choice?.emoji ?? null })} />
    {resultMessage}
  </div>;
  const title = kind === "EDIT" ? "Edit message" : kind === "DELETE" ? "Delete message" : "Forward message";
  return <Modal open onClose={() => { if (!pending) onClose(); }} title={title} size="md">
    {kind === "EDIT" ? <>
      <p className="mb-3 text-xs text-neutral-400">Your ordinary composer draft is preserved. Telegram checks current edit restrictions when you save.</p>
      <TelegramTextEditor renderEmojiPicker={renderCrmEditorEmojiPicker} value={text} onChange={setText} disabled={blocked} rows={4} singleRowToolbar characterCountLabel={(count) => `${count} / 4096`} />
      <Button disabled={blocked || !text.trim() || text.length > 4096} onClick={() => void execute({ text })}>Save changes</Button>
    </> : null}
    {kind === "DELETE" ? <>
      <p className="mb-4 text-sm text-neutral-200">Delete this message? This action cannot be undone. Removal for everyone is shown only after Telegram confirms it.</p>
      {capabilities?.canDeleteForEveryone ? <label className="mb-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={revoke} onChange={(event) => setRevoke(event.target.checked)} disabled={blocked} />Delete for everyone</label> : <p className="mb-4 text-xs text-neutral-400">Delete for me only.</p>}
      <Button disabled={blocked} onClick={() => void execute({ revoke })}>Confirm deletion</Button>
    </> : null}
    {kind === "FORWARD" && <CrmForwardRecipients workspaceId={workspaceId} accountId={accountId}
      sourceId={message.conversationId} disabled={blocked} onSelect={(destinationConversationId) => void execute({ destinationConversationId })} />}
    {resultMessage}
    {kind !== "DELETE" && <Button variant="secondary" className="mt-3" disabled={pending} onClick={onClose}>Cancel</Button>}
  </Modal>;
}
