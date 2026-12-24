"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { setCrmConversationArchive } from "@/lib/features/growth/crm-inbox-api";
import { patchInboxConversation } from "@/lib/features/growth/crm-inbox-cache";
import { archiveFields, beginInboxOptimistic, rollbackInbox } from "@/lib/features/growth/crm-inbox-optimistic";
import { useOptionalAppToast } from "@/providers/toast-provider";
import { useCrmSalesCopy } from "./crm-sales-copy";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";

/** Archives (or restores) a dialog at once from loaded data; the row returns if the server refuses. */
export function useCrmConversationArchive() {
  const client = useQueryClient();
  const toast = useOptionalAppToast();
  const t = useCrmSalesCopy();
  return useMutation({
    mutationFn: ({ id, archived }: { id: string; archived: boolean }) => setCrmConversationArchive(id, !archived),
    onMutate: async ({ id, archived }) => {
      const snapshot = await beginInboxOptimistic(client, id);
      patchInboxConversation(client, id, { state: archived ? "ACTIVE" : "ARCHIVED" });
      return { snapshot };
    },
    onError: (_error, _vars, context) => {
      rollbackInbox(client, context?.snapshot, archiveFields);
      toast?.pushToast(t("crmInbox.archiveFailed"), "error");
    },
    onSuccess: ({ state }, { id }) => patchInboxConversation(client, id, { state }),
    onSettled: (_data, _error, { id }) => {
      void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxFacets() });
      void client.invalidateQueries({ queryKey: telegramCrmKeys.conversationDetail(id) });
      void client.invalidateQueries({ queryKey: telegramCrmKeys.salesWorkflow(id) });
    },
  });
}
