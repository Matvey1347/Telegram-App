"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CreateCrossPromotionPlanPayload, CrossPromotionPlan, CrossPromotionPlanKind } from "@telegram-system/shared";
import { Modal } from "@/components/ui/primitives";
import { useModalAction } from "@/hooks/use-modal-action";
import { telegramChannelNetworksApi, telegramChannelsApi } from "@/lib/api";
import { crossPromotionPlanKeys, crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import { withFreshApiReads } from "@/lib/http/api-client";
import { networkKeys, telegramChannelKeys, telegramPublicationScheduleKeys } from "@/lib/query-keys";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useAppToast } from "@/providers/toast-provider";
import { CrossPromotionKindChoice, type PromotionKind } from "./cross-promotion-create-steps";
import { CrossPromotionDraftChooser } from "./cross-promotion-draft-chooser";
import { crossPromotionSavePath } from "./cross-promotion-plan-save-mode";
import { savePartialProblem, summarizeSaveReport } from "./cross-promotion-save-report";
import { useCrossPromotionRescheduleJob, useCrossPromotionScheduleJob } from "./use-cross-promotion-schedule-job";
import { useUiText } from "@/i18n/ui-text";

/** First step of a new promotion: its type, then a saved draft of that type or a clean form. */
export function PromotionKindWindow({ open, kind, onSelect, onOpen, onClose }: {
  open: boolean; kind: PromotionKind; onSelect: (kind: PromotionKind) => void; onOpen: (draftId: string | null) => void; onClose: () => void;
}) {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  return (
    <Modal open={open} title={i18n?.t("ads.promotion_type") ?? tx("Promotion type")} onClose={onClose}>
      <div className="space-y-4">
        <CrossPromotionKindChoice kind={kind} onSelect={onSelect} />
        <CrossPromotionDraftChooser kind={kind} onOpen={onOpen} />
      </div>
    </Modal>
  );
}

/**
 * What the promotion window reads and how it saves, for the promotions page and for the window
 * opened over any other page. Nothing is requested until the window is `open`; `alsoChannels` is
 * the page's own need for the channel list. `onSaved` closes the window.
 */
export function usePromotionPlanWindow({ open, modalKind, alsoChannels = false, onSaved }: {
  open: boolean; modalKind: CrossPromotionPlanKind; alsoChannels?: boolean; onSaved: () => void;
}) {
  const qc = useQueryClient();
  const i18n = useOptionalI18n();
  const { pushToast } = useAppToast();
  const planAction = useModalAction();
  const scheduleJob = useCrossPromotionScheduleJob();
  const rescheduleJob = useCrossPromotionRescheduleJob();
  const refreshCalendar = () =>
    qc.invalidateQueries({
      queryKey: telegramPublicationScheduleKeys.calendarRoot(),
    });
  const channelsQuery = useQuery({
    queryKey: telegramChannelKeys.select(),
    queryFn: () => telegramChannelsApi.select(),
    enabled: open || alsoChannels,
  });
  const networksQuery = useQuery({
    queryKey: networkKeys.options(),
    queryFn: () => withFreshApiReads(telegramChannelNetworksApi.listOptions),
    enabled: open,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  // Wait for the first options read in this opening. A later invalidation must
  // not restart the draft session or discard the person's current selection.
  const [networkSeedReady, setNetworkSeedReady] = useState(false);
  if (!open && networkSeedReady) setNetworkSeedReady(false);
  if (open && !networksQuery.isFetching && !networkSeedReady) setNetworkSeedReady(true);
  const networksLoading = !networkSeedReady && networksQuery.isFetching;

  const runPlanAction = async <T,>(action: () => Promise<T>) => {
    const result = await planAction.run(action, { rethrow: true });
    return (result as { status: "success"; value: T }).value;
  };
  const saveMutation = useMutation({
    mutationFn: async ({ payload, workspaceId, plan }: { payload: CreateCrossPromotionPlanPayload; workspaceId?: string; plan: CrossPromotionPlan | null }) => {
      switch (crossPromotionSavePath(plan, payload)) {
        // A new plan is created by a server job, which no closed page stops.
        case "SCHEDULE_NEW":
          return workspaceId ? scheduleJob(payload, workspaceId) : scheduleJob(payload);
        // The server saves a started promotion and schedules any new future
        // partner post in Telegram in this one call.
        case "SAVE_STARTED":
          return crossPromotionPlansApi.updateCompleted(plan!.id, payload);
        // Replacing the posts of a saved plan is a server job as well.
        case "RESCHEDULE_ALL":
          return workspaceId ? rescheduleJob(plan!.id, payload, workspaceId) : rescheduleJob(plan!.id, payload);
      }
    },
    onSuccess: async (result, { workspaceId }) => {
      if (workspaceId && localStorage.getItem("selected-workspace-id") !== workspaceId) return;
      const report = summarizeSaveReport(result && "saveReport" in result ? result.saveReport : undefined);
      void Promise.all([
        qc.invalidateQueries({ queryKey: crossPromotionPlanKeys.combined }),
        qc.invalidateQueries({ queryKey: telegramChannelKeys.lists() }),
        qc.invalidateQueries({ queryKey: telegramChannelKeys.cardLists() }),
        refreshCalendar(),
        qc.invalidateQueries({
          queryKey: telegramChannelKeys.trafficAttributions(),
        }),
      ]).catch(() => undefined);
      if (report.partial) {
        // Part of the save did not reach Telegram: keep the form open with
        // what the user entered; saving again repeats only what is still
        // different from Telegram (the server compares with its own state).
        pushToast(
          savePartialProblem(report, i18n?.t),
          "error",
        );
        return;
      }
      onSaved();
    },
    // A stream can disconnect after the server has already persisted a
    // partial plan. Refresh it so the user can continue that exact plan
    // instead of submitting the browser draft as a duplicate.
    onError: (_error, { workspaceId }) =>
      !workspaceId || localStorage.getItem("selected-workspace-id") === workspaceId
        ? qc.invalidateQueries({ queryKey: crossPromotionPlanKeys.combined }) : undefined,
  });
  const saveDraftMutation = useMutation({
    mutationFn: ({
      draft,
      id,
    }: {
      draft: Record<string, unknown>;
      id?: string;
    }) => crossPromotionPlansApi.saveDraft(modalKind, draft, id),
    onSuccess: async () => {
      await qc.invalidateQueries({
        queryKey: crossPromotionPlanKeys.combined,
      });
      onSaved();
    },
  });
  return { channelsQuery, networksQuery, networksLoading, runPlanAction, saveMutation, saveDraftMutation };
}
