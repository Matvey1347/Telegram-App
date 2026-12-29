import { useEffect, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CrmConversationListItem } from "@telegram-system/shared";
import { patchInboxConversation } from "@/lib/features/growth/crm-inbox-cache";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";

/** Every open chat with a person has a client card: a missing one is made without asking. The server never makes a second. */
export function useConversationCard(conversation: CrmConversationListItem, enabled: boolean) {
  const client = useQueryClient();
  const asked = useRef<string | null>(null);
  const { mutate, isError } = useMutation({
    mutationFn: (chat: CrmConversationListItem) => telegramCrmApi.promoteInboxPeer(chat.telegramCrmPeerId, "NEW"),
    onSuccess: ({ contact: { id, displayName, stage, nextContactAt } }, chat) => {
      client.setQueryData(telegramCrmKeys.conversationDetail(chat.id), { ...chat, contactId: id });
      patchInboxConversation(client, chat.id, { contact: { id, displayName, stage, nextContactAt } });
      void client.invalidateQueries({ queryKey: telegramCrmKeys.contactLists() });
    },
  });
  const missing = enabled && !conversation.contactId;
  useEffect(() => {
    if (!missing || asked.current === conversation.id) return;
    asked.current = conversation.id;
    mutate(conversation);
  }, [conversation, missing, mutate]);
  return { failed: missing && isError, retry: () => mutate(conversation) };
}
