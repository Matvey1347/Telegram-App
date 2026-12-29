"use client";

import { useRef, useState } from "react";
import { useMutation, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import type { CrmConversationListItem, CrmCopilotSendApproval, CrmMessageListItem, CrmMessagesCursorPage } from "@telegram-system/shared";
import { chatRequestFailure } from "@/lib/features/growth/crm-chat-actions-api";
import { patchInboxMessage } from "@/lib/features/growth/crm-inbox-cache";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { appendCrmMessage, markOptimisticCrmMessageFailed, reconcileCrmMessage, telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";

function optimisticMessage(
  conversation: CrmConversationListItem,
  text: string,
  key: string,
  ai?: CrmCopilotSendApproval,
  replyToMessageId?: string,
): CrmMessageListItem {
  const now = new Date().toISOString();
  return {
    id: `optimistic:${key}`,
    workspaceId: conversation.workspaceId,
    conversationId: conversation.id,
    telegramMessageId: `pending:${key}`,
    telegramMessageIdNumeric: null,
    clientIdempotencyKey: key,
    mtprotoAccountId: conversation.mtprotoAccountId,
    direction: "OUTBOUND",
    origin: "MANUAL",
    sentByMemberId: null,
    text,
    contentMetadata: ai || replyToMessageId ? { ...ai, ...(replyToMessageId ? { replyToMessageId } : {}) } : null,
    sentAt: now,
    editedAt: null,
    readState: "UNKNOWN",
    deliveryState: "PENDING",
    createdAt: now,
    sentByMember: null,
  };
}

/** Owns the submit lock and receipt reconciliation for one mounted conversation. */
export function useCrmThreadSend(conversation: CrmConversationListItem, historyReady: boolean, localManualSend = false) {
  const client = useQueryClient();
  const sending = useRef(false);
  const [unknownSend, setUnknownSend] = useState(false);
  const messageKey = telegramCrmKeys.messagesInfinite(conversation.id);
  const confirmedMessage = (key: string) => {
    for (const page of client.getQueryData<InfiniteData<CrmMessagesCursorPage>>(messageKey)?.pages ?? []) {
      const message = page.items.find((item) =>
        item.clientIdempotencyKey === key &&
        (item.deliveryState === "SENT" || item.deliveryState === "DELIVERED"));
      if (message) return message;
    }
  };
  const send = useMutation({
    mutationFn: ({
      body,
      key,
      ai,
      replyToMessageId,
    }: {
      body: string;
      key: string;
      ai?: CrmCopilotSendApproval;
      replyToMessageId?: string;
    }) =>
      (localManualSend ? telegramCrmApi.sendLocalChatMessage : telegramCrmApi.sendManualMessage)(conversation.id, {
        text: body,
        clientIdempotencyKey: key,
        ...(ai ?? {}),
        ...(replyToMessageId ? { replyToMessageId } : {}),
      }),
    onMutate: ({ body, key, ai, replyToMessageId }) => {
      appendCrmMessage(
        client,
        conversation.id,
        optimisticMessage(conversation, body, key, ai, replyToMessageId),
      );
    },
    onSuccess: (result) => {
      reconcileCrmMessage(client, conversation.id, result.message);
      patchInboxMessage(client, result.message);
    },
    onError: (error, variables) => {
      if (confirmedMessage(variables.key)) return;
      const isKnownRejection = chatRequestFailure(error).status === "FAILED";
      if (isKnownRejection) markOptimisticCrmMessageFailed(client, conversation.id, variables.key);
      else {
        setUnknownSend(true);
        client.setQueryData<InfiniteData<CrmMessagesCursorPage>>(messageKey, (data) => data ? { ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.map((item) => item.id === `optimistic:${variables.key}` ? { ...item, deliveryState: "UNKNOWN" } : item) })) } : data);
      }
    },
    onSettled: () => {
      sending.current = false;
    },
  });
  const checkSend = useMutation({
    mutationFn: () => {
      const key = send.variables?.key;
      if (!key) return Promise.resolve(null);
      const message = confirmedMessage(key);
      return message
        ? Promise.resolve({ message, idempotentReplay: true })
        : telegramCrmApi.getManualSendReceipt(conversation.id, key);
    },
    onSuccess: (result) => {
      if (!result) return;
      reconcileCrmMessage(client, conversation.id, result.message);
      patchInboxMessage(client, result.message);
      setUnknownSend(false);
    },
  });
  const sendText = async (
    body: string,
    key: string,
    ai?: CrmCopilotSendApproval,
    replyToMessageId?: string,
  ) => {
    if (
      !historyReady ||
      !body.trim() ||
      body.length > 4096 ||
      sending.current ||
      unknownSend
    )
      return false;
    const matchesConfirmed = () => {
      const message = confirmedMessage(key);
      return message?.text === body.trim() &&
        (message.contentMetadata?.requestReplyToMessageId ?? null) === (replyToMessageId ?? null);
    };
    if (matchesConfirmed()) return true;
    sending.current = true;
    try {
      await send.mutateAsync({ body: body.trim(), key, ai, replyToMessageId });
      return true;
    } catch {
      return matchesConfirmed();
    }
  };
  return { send, unknownSend, checkSend, sendText };
}
