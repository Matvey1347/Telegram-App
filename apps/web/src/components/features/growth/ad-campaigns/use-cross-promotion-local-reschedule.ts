"use client";

import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { CrossPromotionLocalRescheduleReceipt } from "@telegram-system/shared";
import type { ApiRequestScope } from "@/lib/http/api-client";
import { crossPromotionLocalRescheduleApi } from "@/lib/features/growth/cross-promotion-local-reschedule-api";
import { crossPromotionPlanKeys } from "@/lib/features/growth/cross-promotion-plans-api";
import { useDurableImportOperation } from "@/components/features/telegram/telegram/use-durable-import-operation";
import {
  promotionRescheduleCommandKey,
  refreshPromotionScheduleProjection,
  type PromotionRescheduleInput as Input,
} from "./cross-promotion-reschedule-projection";

export function useCrossPromotionLocalReschedule(
  scope: ApiRequestScope | null,
  planId: string | undefined,
  open: boolean,
) {
  const client = useQueryClient();
  const listKeyFor = useCallback(
    (workspaceId: string, actorId: string) => [
      ...crossPromotionPlanKeys.all,
      "local-reschedules",
      workspaceId,
      actorId,
      planId,
    ],
    [planId],
  );
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [pending, setPending] = useState<{ key: string; input: Input } | null>(
    null,
  );
  const scopeKey = JSON.stringify([scope?.workspaceId, scope?.actorId, planId]);
  const pendingInput = pending?.key === scopeKey ? pending.input : null;
  const applyReceipt = async (
    receipt: CrossPromotionLocalRescheduleReceipt,
  ) => {
    if (!scope || receipt.planId !== planId)
      throw new Error("The reschedule belongs to another promotion.");
    await refreshPromotionScheduleProjection(
      client,
      scope,
      planId,
      receipt.resultPlanRevision,
      receipt.results,
    );
    setConfirmed(receipt.id);
  };
  const job = useDurableImportOperation<
    CrossPromotionLocalRescheduleReceipt,
    Input
  >({
    open: Boolean(open && planId && scope),
    requestScope: scope ?? undefined,
    listKeyFor,
    operationApi: {
      list: (request, signal) =>
        crossPromotionLocalRescheduleApi.list(request, planId!, signal),
      detail: (request, id, signal) =>
        crossPromotionLocalRescheduleApi.detail(request, planId!, id, signal),
      admit: (request, input, clientCommandId) =>
        crossPromotionLocalRescheduleApi.admit(request, planId!, {
          ...input,
          clientCommandId,
        }),
      commandKey: (workspaceId, actorId, input) =>
        JSON.stringify([
          "vp-local-reschedule",
          workspaceId,
          actorId,
          planId,
          promotionRescheduleCommandKey(input),
        ]),
      recoveredCommand: (receipt) => ({
        clientCommandId: receipt.clientCommandId,
        input: {
          expectedPlanRevision: receipt.expectedPlanRevision,
          changes: receipt.changes,
        },
      }),
      hasAppliedItems: (receipt) => receipt.status === "SUCCESS",
      expiredCode: "TELEGRAM_LOCAL_RESCHEDULE_COMMAND_EXPIRED",
    },
    onApplied: applyReceipt,
  });
  const selected = job.operation;
  const verified = Boolean(selected && confirmed === selected.id);
  const show = Boolean(
    open && planId && (pendingInput || (selected && dismissed !== selected.id)),
  );
  return {
    ...job,
    show,
    verified,
    pendingInput,
    submit: async (input: Input) => {
      setPending({ key: scopeKey, input });
      await job.admit(input).catch(() => undefined);
    },
    retry: () => {
      if (pendingInput) void job.admit(pendingInput).catch(() => undefined);
    },
    refresh: () => {
      if (selected && !verified)
        void applyReceipt(selected).catch(() => undefined);
      else job.refresh();
    },
    dismiss: () => {
      setDismissed(selected?.id ?? null);
      setPending(null);
    },
  };
}
