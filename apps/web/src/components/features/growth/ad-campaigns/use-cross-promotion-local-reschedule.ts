"use client";

import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type {
  CrossPromotionLocalRescheduleCommand,
  CrossPromotionLocalRescheduleReceipt,
  CrossPromotionPlan,
} from "@telegram-system/shared";
import {
  assertActiveRequestScope,
  type ApiRequestScope,
} from "@/lib/http/api-client";
import { crossPromotionLocalRescheduleApi } from "@/lib/features/growth/cross-promotion-local-reschedule-api";
import { crossPromotionPlanKeys } from "@/lib/features/growth/cross-promotion-plans-api";
import {
  telegramChannelKeys,
  telegramPublicationScheduleKeys,
} from "@/lib/query-keys";
import { useDurableImportOperation } from "@/components/features/telegram/telegram/use-durable-import-operation";

type Input = Omit<CrossPromotionLocalRescheduleCommand, "clientCommandId">;
const changeKey = (input: Input) =>
  JSON.stringify([
    input.expectedPlanRevision,
    ...input.changes.map((change) => [
      change.publicationId,
      change.channelId,
      change.postId,
      change.originalScheduledAt,
      change.scheduledAt,
      change.expectedRevision,
    ]),
  ]);

function verifyPlan(
  plan: CrossPromotionPlan,
  receipt: CrossPromotionLocalRescheduleReceipt,
) {
  if (
    plan.id !== receipt.planId ||
    !(Date.parse(plan.updatedAt) >= Date.parse(receipt.resultPlanRevision))
  )
    throw new Error("Could not verify the confirmed promotion revision.");
  if (Date.parse(plan.updatedAt) > Date.parse(receipt.resultPlanRevision))
    return;
  for (const result of receipt.results) {
    const link = plan.placementPostIds.find(
      (item) =>
        item.managedPostId === result.postId &&
        item.telegramChannelId === result.channelId &&
        (item.publicationId ?? null) === result.publicationId,
    );
    if (
      !link?.schedule ||
      Date.parse(link.schedule.scheduledAt) !==
        Date.parse(result.scheduledAt) ||
      !(
        Date.parse(link.schedule.updatedAt) >= Date.parse(result.resultRevision)
      )
    )
      throw new Error("Could not verify the saved promotion schedule.");
  }
}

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
    assertActiveRequestScope(scope);
    const fresh = await crossPromotionLocalRescheduleApi.currentPlan(
      scope,
      planId,
    );
    assertActiveRequestScope(scope);
    verifyPlan(fresh, receipt);
    client.setQueriesData<CrossPromotionPlan[]>(
      { queryKey: crossPromotionPlanKeys.combined, exact: true },
      (current) =>
        current?.map((plan) => (plan.id === fresh.id ? fresh : plan)),
    );
    await Promise.all([
      client.invalidateQueries({ queryKey: crossPromotionPlanKeys.combined }),
      client.invalidateQueries({
        queryKey: crossPromotionPlanKeys.list(fresh.kind),
      }),
      client.invalidateQueries({
        queryKey: telegramPublicationScheduleKeys.calendarRoot(),
      }),
      client.invalidateQueries({ queryKey: telegramChannelKeys.lists() }),
      client.invalidateQueries({ queryKey: telegramChannelKeys.cardLists() }),
    ]);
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
          changeKey(input),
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
