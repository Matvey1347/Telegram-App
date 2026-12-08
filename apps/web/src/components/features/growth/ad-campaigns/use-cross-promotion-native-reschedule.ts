"use client";

import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { CrossPromotionNativeRescheduleOperation } from "@telegram-system/shared";
import type { ApiRequestScope } from "@/lib/http/api-client";
import { crossPromotionNativeRescheduleApi } from "@/lib/features/growth/cross-promotion-local-reschedule-api";
import { crossPromotionPlanKeys } from "@/lib/features/growth/cross-promotion-plans-api";
import { useDurableImportOperation } from "@/components/features/telegram/telegram/use-durable-import-operation";
import {
  promotionRescheduleCommandKey,
  refreshPromotionScheduleProjection,
  type PromotionRescheduleInput,
} from "./cross-promotion-reschedule-projection";

const publicationId = (value: string) =>
  value === "legacy-publisher-publication" ? null : value;
const receiptKey = (receipt: CrossPromotionNativeRescheduleOperation) =>
  `${receipt.id}:${receipt.updatedAt}`;

export function useCrossPromotionNativeReschedule(
  scope: ApiRequestScope | null,
  planId: string | undefined,
  open: boolean,
) {
  const client = useQueryClient();
  const listKeyFor = useCallback(
    (workspaceId: string, actorId: string) => [
      ...crossPromotionPlanKeys.all,
      "native-reschedules",
      workspaceId,
      actorId,
      planId,
    ],
    [planId],
  );
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [pending, setPending] = useState<{
    key: string;
    input: PromotionRescheduleInput;
  } | null>(null);
  const scopeKey = JSON.stringify([scope?.workspaceId, scope?.actorId, planId]);
  const pendingInput = pending?.key === scopeKey ? pending.input : null;
  const applyReceipt = async (
    receipt: CrossPromotionNativeRescheduleOperation,
  ) => {
    if (!scope || !planId || receipt.planId !== planId || !receipt.items)
      throw new Error("Could not read the complete promotion receipt.");
    const completed = receipt.items.filter((item) => item.status === "SUCCESS");
    if (completed.length !== receipt.succeeded)
      throw new Error("Saved promotion result is incomplete.");
    const results = completed.map((item) => {
      if (!item.promotion?.resultPlanRevision || !item.resultRevision)
        throw new Error("Publication confirmation is incomplete.");
      return {
        postId: item.postId,
        channelId: item.channelId,
        publicationId: publicationId(item.promotion.publicationId),
        scheduledAt: item.scheduledAt,
        resultRevision: item.resultRevision,
        planRevision: item.promotion.resultPlanRevision,
      };
    });
    if (results.length)
      await refreshPromotionScheduleProjection(
        client,
        scope,
        planId,
        new Date(
          Math.max(...results.map((result) => Date.parse(result.planRevision))),
        ).toISOString(),
        results,
      );
    setConfirmed(receiptKey(receipt));
  };
  const job = useDurableImportOperation<
    CrossPromotionNativeRescheduleOperation,
    PromotionRescheduleInput
  >({
    open: Boolean(open && planId && scope),
    requestScope: scope ?? undefined,
    listKeyFor,
    loadSelectedDetail: true,
    operationApi: {
      list: (request, signal) =>
        crossPromotionNativeRescheduleApi.list(request, planId!, signal),
      detail: (request, id, signal) =>
        crossPromotionNativeRescheduleApi.detail(request, planId!, id, signal),
      admit: (request, input, clientCommandId) =>
        crossPromotionNativeRescheduleApi.admit(request, planId!, {
          ...input,
          clientCommandId,
        }),
      cancel: (request, id) =>
        crossPromotionNativeRescheduleApi.cancel(request, planId!, id),
      commandKey: (workspaceId, actorId, input) =>
        JSON.stringify([
          "vp-native-reschedule",
          workspaceId,
          actorId,
          planId,
          promotionRescheduleCommandKey(input),
        ]),
      recoveredCommand: (receipt) =>
        receipt.items
          ? {
              clientCommandId: receipt.clientCommandId,
              input: {
                expectedPlanRevision: receipt.expectedPlanRevision,
                changes: receipt.items
                  .map((item) => ({
                    postId: item.postId,
                    channelId: item.channelId,
                    publicationId: publicationId(item.promotion!.publicationId),
                    originalScheduledAt: item.originalScheduledAt,
                    scheduledAt: item.scheduledAt,
                    expectedRevision: item.expectedRevision,
                  }))
                  .sort((a, b) => a.postId.localeCompare(b.postId)),
              },
            }
          : undefined,
      hasAppliedItems: (receipt) => receipt.succeeded > 0,
      expiredCode: "TELEGRAM_NATIVE_RESCHEDULE_COMMAND_EXPIRED",
    },
    onApplied: applyReceipt,
  });
  const selected = job.operation;
  const verified = Boolean(
    selected?.items &&
    !job.active &&
    (!selected.succeeded || confirmed === receiptKey(selected)),
  );
  return {
    ...job,
    verified,
    pendingInput,
    show: Boolean(
      open &&
      planId &&
      (pendingInput || (selected && dismissed !== selected.id)),
    ),
    submit: async (input: PromotionRescheduleInput) => {
      setPending({ key: scopeKey, input });
      await job.admit(input).catch(() => undefined);
    },
    retry: () => {
      if (pendingInput) void job.admit(pendingInput).catch(() => undefined);
    },
    refresh: () => {
      if (selected?.items && !job.active && !verified)
        void applyReceipt(selected).catch(() => undefined);
      else job.refresh();
    },
    dismiss: () => {
      setDismissed(selected?.id ?? null);
      setPending(null);
    },
  };
}
