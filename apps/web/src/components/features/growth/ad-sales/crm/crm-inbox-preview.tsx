"use client";

import { useMemo } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { MessageCircle } from "lucide-react";
import { ChatThread } from "@/components/chat/chat-thread";
import { crmChatDayLabel } from "./crm-chat-day-label";
import { crmChatCapabilities, toChatMessage } from "./crm-chat-adapter";
import { Button, Modal } from "@/components/ui/primitives";
import { crmMessagesOptions } from "@/lib/features/growth/crm-chat-cache";
import { useCrmReactionAssets } from "@/lib/features/growth/use-crm-reaction-assets";

export function CrmInboxPreview({ conversationId, title, onClose, onOpen }: {
  conversationId: string;
  title: string;
  onClose: () => void;
  onOpen: () => void;
}) {
  const history = useInfiniteQuery(crmMessagesOptions(conversationId));
  const firstPage = history.data?.pages[0];
  const messages = useMemo(() => firstPage?.items.slice(0, 8).reverse() ?? [], [firstPage]);
  const assets = useCrmReactionAssets(messages[0]?.workspaceId ?? "", conversationId, messages);
  const chatMessages = useMemo(() => messages.map((message) => toChatMessage(message, messages, undefined, assets)), [messages, assets]);
  return (
    <Modal open onClose={onClose} title={title} size="md">
      <div className="h-[min(55dvh,32rem)] overflow-hidden rounded-xl bg-neutral-950">
        <ChatThread presentation="telegram" formatDayLabel={crmChatDayLabel} threadId={conversationId} contextMenuOnly messages={chatMessages}
          capabilities={crmChatCapabilities(false)} loading={history.isPending} error={history.isError && !messages.length}
          onRetry={() => void history.refetch()} emptyText="Сообщений пока нет." />
      </div>
      <div className="mt-3 flex justify-end"><Button onClick={onOpen}><MessageCircle size={16} /> Открыть чат</Button></div>
    </Modal>
  );
}
