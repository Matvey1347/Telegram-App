import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CrmConversationListItem } from "@telegram-system/shared";
import { patchInboxConversation } from "@/lib/features/growth/crm-inbox-cache";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";

/** Makes a client out of a conversation that has none and links the two. */
export function useCreateCrmClient(conversation: CrmConversationListItem) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => telegramCrmApi.promoteInboxPeer(conversation.telegramCrmPeerId, "LEAD"),
    onSuccess: ({ contact: { id, displayName, stage, nextContactAt } }) => {
      client.setQueryData(telegramCrmKeys.conversationDetail(conversation.id), { ...conversation, contactId: id });
      patchInboxConversation(client, conversation.id, { contact: { id, displayName, stage, nextContactAt } });
      void client.invalidateQueries({ queryKey: telegramCrmKeys.contactLists() });
    },
  });
}
