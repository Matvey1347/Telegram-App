"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { CrmBoardManualStatus } from "@telegram-system/shared";
import { applyOptimisticStatus, beginInboxOptimistic, rollbackInbox, statusFields } from "@/lib/features/growth/crm-inbox-optimistic";
import { crmSalesWorkflowApi } from "@/lib/features/growth/crm-sales-workflow-api";
import { reconcileCrmSalesWorkflow } from "@/lib/features/growth/crm-sales-workflow-cache";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";

/** Moves a dialog to a manual status instantly from loaded data and rolls back if the server refuses. */
export function useCrmConversationStatus(conversationId: string, contactId?: string) {
  const client = useQueryClient();
  const [sharedChoice, setSharedChoice] = useState<{ peerCount: number; peerVersion: string; manualStatus: CrmBoardManualStatus | null } | null>(null);
  const readSharedConflict = (error: unknown, manualStatus: CrmBoardManualStatus | null) => {
    const response = (error as { response?: { status?: number; data?: { code?: string; details?: { peerCount?: unknown; peerVersion?: unknown } } } })?.response;
    const data = response?.data;
    const details = data?.details;
    if (response?.status !== 409 || data?.code !== "CRM_SHARED_CONTACT" || typeof details?.peerCount !== "number" || typeof details.peerVersion !== "string") return false;
    setSharedChoice({ peerCount: details.peerCount, peerVersion: details.peerVersion, manualStatus });
    return true;
  };
  const mutation = useMutation({
    mutationFn: (manualStatus: CrmBoardManualStatus | null) => crmSalesWorkflowApi.setStatus(conversationId, { manualStatus }),
    onMutate: async (manualStatus) => {
      // The server may require a choice for a shared card; do not briefly move
      // all its chats before that choice is made.
      if (contactId) return { snapshot: undefined };
      const snapshot = await beginInboxOptimistic(client, conversationId, contactId);
      applyOptimisticStatus(client, conversationId, contactId, manualStatus);
      return { snapshot };
    },
    onError: (error, status, context) => {
      rollbackInbox(client, context?.snapshot, statusFields);
      readSharedConflict(error, status);
    },
    onSuccess: (workflow) => reconcileCrmSalesWorkflow(client, workflow),
    onSettled: () => void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxFacets() }),
  });
  const confirm = useMutation({
    mutationFn: (choice: "ALL" | "PERSON") => crmSalesWorkflowApi.setStatus(conversationId, {
      manualStatus: sharedChoice!.manualStatus, sharedChoice: choice, peerVersion: sharedChoice!.peerVersion,
    }),
    onSuccess: (workflow, choice) => {
      mutation.reset();
      setSharedChoice(null);
      if (choice === "ALL") reconcileCrmSalesWorkflow(client, workflow);
      // Splitting changes contact identity and tags, which are not in the workflow response.
      if (choice === "PERSON") {
        void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxConversations() });
        void client.invalidateQueries({ queryKey: telegramCrmKeys.conversationDetail(conversationId) });
      }
      void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxFacets() });
    },
    onError: (error) => { if (sharedChoice) readSharedConflict(error, sharedChoice.manualStatus); },
  });
  return { ...mutation, isPending: mutation.isPending || confirm.isPending, sharedChoice,
    cancelSharedChoice: () => { setSharedChoice(null); mutation.reset(); confirm.reset(); },
    confirmSharedChoice: confirm.mutate, sharedChoiceError: confirm.isError };
}
