"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CrmBoardManualStatus } from "@telegram-system/shared";
import { applyOptimisticStatus, beginInboxOptimistic, rollbackInbox, statusFields } from "@/lib/features/growth/crm-inbox-optimistic";
import { crmSalesWorkflowApi } from "@/lib/features/growth/crm-sales-workflow-api";
import { reconcileCrmSalesWorkflow } from "@/lib/features/growth/crm-sales-workflow-cache";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";

/** Moves a dialog to a manual status instantly from loaded data and rolls back if the server refuses. */
export function useCrmConversationStatus(conversationId: string, contactId?: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (manualStatus: CrmBoardManualStatus | null) => crmSalesWorkflowApi.setStatus(conversationId, { manualStatus }),
    onMutate: async (manualStatus) => {
      const snapshot = await beginInboxOptimistic(client, conversationId, contactId);
      applyOptimisticStatus(client, conversationId, contactId, manualStatus);
      return { snapshot };
    },
    onError: (_error, _status, context) => rollbackInbox(client, context?.snapshot, statusFields),
    onSuccess: (workflow) => reconcileCrmSalesWorkflow(client, workflow),
    onSettled: () => void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxFacets() }),
  });
}
