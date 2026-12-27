"use client";

import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import type { CrmConversationListItem, CrmMessageListItem, ResolvedEmoji } from "@telegram-system/shared";
import { ChatThread } from "@/components/chat/chat-thread";
import { crmChatDayLabel } from "./crm-chat-day-label";
import { chatDetailsAreMobile, useChatDetailsMobile } from "@/components/chat/use-chat-details-mobile";
import { Button } from "@/components/ui/primitives";
import { CircleCheck, Sparkles } from "lucide-react";
import { crmChatCapabilities, toChatMessage } from "./crm-chat-adapter";
import {
  CrmMessageComposer,
  type CrmComposerApprovalSource,
  type CrmMessageComposerHandle,
} from "./crm-message-composer";
import { useCrmReactionAssets } from "@/lib/features/growth/use-crm-reaction-assets";
import { useCrmThread } from "./use-crm-thread";
import { useCrmAutoRead } from "./use-crm-auto-read";
import { CrmCopilot, type CrmCopilotHandle } from "./copilot/crm-copilot";
import { messageAiApproval } from "./crm-composer-draft";
import { CrmMessageActionDialog, type MessageActionSelection } from "./crm-message-action-dialog";
import { CrmChatMediaControls } from "./crm-chat-media-controls";
import { useCrmChatActions } from "./use-crm-chat-actions";
import type { ChatActionAnchor, ChatMessage } from "@/components/chat/types";
import { CrmQuickForwardRecipients } from "./crm-forward-recipients";
import { useCrmSalesCopy } from "./crm-sales-copy";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { messageEditorMarkup } from "./crm-chat-entities";
import { useUiLocale, useUiText } from "@/i18n/ui-text";

type ThreadProps = {
  conversation: CrmConversationListItem;
  canSendManual: boolean;
  localManualSend?: boolean;
  sendDisabledReason?: string;
  detailsOpen?: boolean;
  header?: ReactNode;
  accountAvatar?: ResolvedEmoji;
};

/** Keyed session prevents state from following a rapid conversation switch. */
export function CrmMessageThread(props: ThreadProps) {
  return (
    <CrmThreadSession
      key={`${props.conversation.workspaceId}:${props.conversation.id}`}
      {...props}
    />
  );
}

function CrmThreadSession({
  conversation,
  canSendManual,
  localManualSend,
  sendDisabledReason,
  detailsOpen = false,
  header,
  accountAvatar,
}: ThreadProps) {
  const tx = useUiText();
  const uiLocale = useUiLocale();
  const thread = useCrmThread(conversation, localManualSend);
  const t = useCrmSalesCopy();
  const v2 = useIsV2();
  const messages = thread.messages;
  const reactionAssets = useCrmReactionAssets(conversation.workspaceId, conversation.id, messages);
  const originals = useMemo(() => {
    const index = new Map<number | string, CrmMessageListItem>();
    for (const message of messages) { index.set(message.id, message); if (message.telegramMessageIdNumeric != null) index.set(message.telegramMessageIdNumeric, message); }
    return index;
  }, [messages]);
  const readOutboxMax = conversation.lastReadOutboxTelegramMessageId;
  const peerId = conversation.peer?.id;
  const peerPhoto = conversation.peer?.photoUrl;
  const chatMessages = useMemo(() => {
    const avatars = {
      account: accountAvatar,
      peer: peerId && peerPhoto ? { type: "image" as const, id: peerId, url: peerPhoto } : undefined,
    };
    return messages.map((message) => toChatMessage(message, originals, readOutboxMax, reactionAssets, avatars, tx));
  }, [messages, originals, readOutboxMax, reactionAssets, accountAvatar, peerId, peerPhoto, tx]);
  const copilot = useRef<CrmCopilotHandle>(null);
  const composer = useRef<CrmMessageComposerHandle>(null);
  const [approvalSource, setApprovalSource] = useState<CrmComposerApprovalSource>();
  const chat = useCrmChatActions(conversation.id, canSendManual && !localManualSend);
  const [refreshRequested, setRefreshRequested] = useState(false);
  const [edit, setEdit] = useState<{ message: CrmMessageListItem; preview: string } | null>(null);
  const [reply, setReply] = useState<ChatMessage | null>(null);
  const [selection, setSelection] = useState<MessageActionSelection | null>(null);
  const mobileDetails = useChatDetailsMobile();
  const [nearBottom, setNearBottom] = useState(false);
  const [visibleMessageIds, setVisibleMessageIds] = useState<string[]>([]);
  const onNearBottomChange = useCallback((bottom: boolean, ids: string[]) => {
    setNearBottom(bottom);
    setVisibleMessageIds(ids);
  }, []);
  const latestVisibleId = useMemo(() => visibleMessageIds.reduce<number | null>((latest, id) => {
    const numeric = originals.get(id)?.telegramMessageIdNumeric;
    return numeric != null && (latest === null || numeric > latest) ? numeric : latest;
  }, null), [visibleMessageIds, originals]);
  useCrmAutoRead({
    enabled: !(detailsOpen && (mobileDetails || chatDetailsAreMobile())) && !selection && !edit && thread.query.isSuccess && !thread.query.isFetching && !thread.query.error,
    nearBottom,
    unreadCount: conversation.unreadCount,
    latestVisibleId,
    pending: thread.markRead.isPending,
    failed: Boolean(thread.markRead.error),
    markRead: thread.markRead.mutate,
  });
  const capabilities = crmChatCapabilities(canSendManual && !chat.blocked && !thread.unknownSend, chat.capabilities);
  if (localManualSend) Object.assign(capabilities, { canEdit: false, canDelete: false, canReact: false, canForward: false, canUpload: false, canSendVoice: false });
  const selectAction = (kind: MessageActionSelection["kind"], model: ChatMessage, anchor?: ChatActionAnchor) => {
    const message = thread.messages.find((item) => item.id === model.id);
    if (message) setSelection({ kind, message, anchor });
  };
  return (
    <ChatThread presentation="telegram" formatDayLabel={(day) => crmChatDayLabel(day, undefined, tx, uiLocale)}
      contextMenuOnly
      threadId={conversation.id}
      onNearBottomChange={onNearBottomChange}
      messages={chatMessages}
      actions={{ onReply: setReply, onEdit: (model) => {
        const message = originals.get(model.id);
        if (message) setEdit({ message, preview: model.text });
      }, onDelete: (message) => { void chat.execute({ kind: "DELETE", messageId: message.id, revoke: !!chat.capabilities?.canDeleteForEveryone }); }, onDeleteForMe: chat.capabilities?.canDeleteForEveryone ? (message) => { void chat.execute({ kind: "DELETE", messageId: message.id, revoke: false }); } : undefined,
        onReact: (message, anchor) => selectAction("REACTION", message, anchor),
        reactionChoices: chat.capabilities?.reactionEmoji,
        onQuickReact: (message, emoji) => void chat.execute({
          kind: "REACTION", messageId: message.id,
          emoji: message.reactions?.some((reaction) => reaction.emoji === emoji && reaction.chosen) ? null : emoji,
        }), onForward: (message) => selectAction("FORWARD", message),
        forwardRecipients: (message, dismiss) => <CrmQuickForwardRecipients workspaceId={conversation.workspaceId}
          accountId={conversation.mtprotoAccountId} sourceId={conversation.id}
          onBrowse={() => { dismiss(); selectAction("FORWARD", message); }}
          onSelect={(destinationConversationId) => {
            dismiss();
            void chat.execute({ kind: "FORWARD", messageId: message.id, destinationConversationId });
          }} /> }}
      capabilities={capabilities}
      historyOverlay={chat.receipt?.status === "CONFIRMED" ? (
        <span role="status" className="inline-flex items-center gap-1.5 rounded-full border border-emerald-700 bg-emerald-950 px-3 py-1.5 text-xs font-medium text-emerald-200 shadow-md">
          <CircleCheck size={14} aria-hidden /> {t("crmThread.actionConfirmed")}
        </span>
      ) : null}
      header={
        <>
          {header}
          {conversation.unreadCount > 0 ? (
            <div className="mt-1 flex justify-end">
              <Button
                variant="secondary"
                disabled={thread.markRead.isPending}
                onClick={() => thread.markRead.mutate(undefined)}
              >
                {thread.markRead.isPending ? tx("Marking…") : tx("Mark read")}
              </Button>
            </div>
          ) : null}
          {thread.markRead.error ? (
            <p role="alert" className="text-xs text-rose-500">
              {tx("Could not mark this conversation read. Try again.")}
            </p>
          ) : null}
        </>
      }
      loading={thread.query.isLoading}
      error={Boolean(thread.query.error) && !(v2 && thread.query.isFetchNextPageError)}
      onRetry={() => void thread.query.refetch()}
      emptyText={t("crmClients.thread.empty")}
      hasOlder={thread.hasOlder}
      loadingOlder={
        thread.query.isFetchingNextPage || thread.importHistory.isPending || thread.refreshRecent.isPending
      }
      onLoadOlder={() => void thread.loadOlder()}
      olderOnScroll={v2 ? {
        pending: thread.query.isFetchingNextPage || thread.importHistory.isPending,
        failed: thread.query.isFetchNextPageError || thread.importHistory.isError,
        label: t("crmThread.older"), loadingLabel: t("crmThread.olderLoading"),
        failedLabel: t("crmThread.olderFailed"), retryLabel: t("crmThread.retryHistory"),
      } : undefined}
      retryMessage={localManualSend ? undefined : (message) => {
        const failed = thread.messages.find((item) => item.id === message.id);
        if (failed?.clientIdempotencyKey && failed.text) {
          const key = failed.clientIdempotencyKey;
          const draftSession = composer.current;
          void thread
            .sendText(
              failed.text,
              key,
              messageAiApproval(failed.contentMetadata),
              typeof failed.contentMetadata?.replyToMessageId === "string" ? failed.contentMetadata.replyToMessageId : undefined,
            )
            .then((sent) => {
              if (sent) draftSession?.clearSent(key);
            });
        }
      }}
      composer={
        <>
          {localManualSend ? <p className="border-t border-neutral-800 px-3 py-2 text-xs text-amber-300">{t("crmClients.thread.localManualSend")}</p> : null}
          {selection ? <CrmMessageActionDialog key={`${selection.kind}:${selection.message.id}`} selection={selection} workspaceId={conversation.workspaceId} accountId={conversation.mtprotoAccountId} pending={chat.pending} blocked={chat.blocked} onExecute={chat.execute} onClose={() => setSelection(null)} /> : null}
          {chat.receipt && chat.receipt.status !== "CONFIRMED" ? <div role="alert" className="flex flex-wrap items-center gap-2 border-t border-neutral-800 px-3 py-2 text-xs">
            <span>{chat.receipt.status === "UNKNOWN" ? tx("Result unknown. Do not repeat the operation; check its result.") : tx("Operation failed: {reason}", { reason: chat.receipt.errorCode ?? tx("Telegram rejected the action") })}</span>
            {chat.receipt.status === "UNKNOWN" ? <Button variant="secondary" disabled={chat.pending} onClick={() => { void chat.check().then((confirmed) => { if (confirmed && edit) setEdit((current) => current === edit ? null : current); }); }}>{tx("Check result")}</Button> : <Button variant="secondary" onClick={chat.dismiss}>{tx("Dismiss")}</Button>}
          </div> : null}
          {thread.unknownSend ? <div role="alert" className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs text-amber-300"><span>{tx("Send result is unknown. Do not resend the text. A missing receipt does not prove that Telegram rejected it.")}</span><Button variant="secondary" disabled={thread.checkSend.isPending} onClick={() => {
            const key = thread.send.variables?.key;
            void thread.checkSend.mutateAsync().then((result) => { if (result && key) composer.current?.clearSent(key); }).catch(() => undefined);
          }}>{tx("Check send result")}</Button><Button variant="secondary" disabled={thread.refreshRecent.isPending} onClick={() => { setRefreshRequested(true); thread.refreshRecent.mutate(undefined); }}>{tx("Refresh Telegram history")}</Button></div> : null}
          {reply && !edit ? <div className="flex items-center gap-2 border-t border-blue-800 px-3 py-2 text-xs text-blue-200"><span className="min-w-0 flex-1 truncate">{tx("Reply:")}{" "}{reply.text || tx("Attachment")}</span><Button variant="secondary" onClick={() => setReply(null)} disabled={thread.send.isPending}>{tx("Cancel reply")}</Button></div> : null}
          {thread.importHistory.error && !v2 ? (
            <div role="alert" className="px-3 py-2 text-xs text-rose-300">
              {tx("Telegram history could not be loaded. Use Load older to retry.")}
            </div>
          ) : null}
          {refreshRequested && thread.refreshRecent.isError ? (
            <div role="alert" className="flex items-center gap-2 px-3 py-2 text-xs text-rose-300">
              <span>{t("crmThread.historyRefreshFailed")}</span>
              <Button variant="secondary" className="text-xs" onClick={() => thread.refreshRecent.mutate(thread.refreshRecent.variables)}>{t("crmThread.retryHistory")}</Button>
            </div>
          ) : null}
          <CrmCopilot
            ref={copilot}
            workspaceId={conversation.workspaceId}
            conversationId={conversation.id}
            contactId={conversation.contactId}
            canSend={canSendManual}
            compactTrigger
            onInsertCandidate={(draft) => composer.current?.insertCandidate(draft)}
            onInsert={(draft) => {
              composer.current?.insertApproved(draft, approvalSource);
              setApprovalSource((current) => current === approvalSource ? undefined : current);
            }}
            onCorrect={(original, result) => composer.current?.replaceText(original, result) ?? false}
          />
          {canSendManual ? (
            <CrmMessageComposer
              ref={composer}
              workspaceId={conversation.workspaceId}
              conversationId={conversation.id}
              disabled={!thread.query.isSuccess || chat.blocked || thread.unknownSend}
              sending={thread.send.isPending}
              edit={edit ? {
                messageId: edit.message.id,
                initialText: edit.message.origin === "MANUAL" && !edit.message.contentMetadata?.telegramText && !edit.message.contentMetadata?.entities
                  ? edit.message.text ?? ""
                  : messageEditorMarkup(edit.message.text ?? "", edit.message.contentMetadata?.entities),
                preview: edit.preview,
                pending: chat.pending,
                onCancel: () => setEdit(null),
                onSave: async (text) => {
                  const confirmed = await chat.execute({ kind: "EDIT", messageId: edit.message.id, text });
                  if (confirmed) setEdit((current) => current === edit ? null : current);
                  return confirmed;
                },
              } : undefined}
              onSend={async (text, key, ai) => {
                const sent = await thread.sendText(text, key, ai, reply?.id);
                if (sent) setReply(null);
                return sent;
              }}
              extraControls={(hasText) => <><CrmChatMediaControls showVoice={!hasText} capabilities={chat.capabilities} disabled={!!localManualSend || chat.blocked || thread.send.isPending || thread.unknownSend || !thread.query.isSuccess} onUpload={async (body, signal) => {
                if (reply) body.set("replyToMessageId", reply.id);
                const sent = await chat.upload(body, signal);
                if (sent) setReply(null);
                return sent;
              }} /><button type="button" aria-label={tx("AI editor")} title={tx("AI editor")} className="order-none inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-blue-300 hover:bg-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400 disabled:opacity-40" disabled={chat.blocked || thread.send.isPending || thread.unknownSend || !thread.query.isSuccess} onClick={() => copilot.current?.activate(composer.current?.text() ?? "")}><Sparkles size={18} aria-hidden /></button></>}
              onReviewAiEdit={(id, text) => {
                setApprovalSource({ aiDraftId: id, text });
                copilot.current?.review(id, text);
              }}
            />
          ) : (
            <p className="shrink-0 border-t border-neutral-800 p-3 text-xs text-neutral-400">
              {sendDisabledReason ||
                tx("You do not have permission to send manual CRM messages.")}
            </p>
          )}
        </>
      }
    />
  );
}
