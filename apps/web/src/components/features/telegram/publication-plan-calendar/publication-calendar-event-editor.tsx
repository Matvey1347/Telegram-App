"use client";

import { useMemo, useState, type ComponentProps, type Dispatch, type SetStateAction } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CreateCrossPromotionPlanPayload,
  UpdateCrossPromotionPlanDetails,
  CrossPromotionPlan,
  CrossPromotionSaveReport,
  TelegramPublicationPlanCalendarEvent,
} from "@telegram-system/shared";
import { AdSalesSaleDetailsDialog } from "@/components/features/growth/ad-sales/ad-sales-sale-details-dialog";
import { AdSalesPostLinkDialogs } from "@/components/features/growth/ad-sales/ad-sales-post-link-dialogs";
import { useCrossPromotionPublishNowJob, useCrossPromotionPublishPublicationNowJob,
  useCrossPromotionUpdatePublicationsJob, useCrossPromotionRescheduleJob } from "@/components/features/growth/ad-campaigns/use-cross-promotion-schedule-job";
import { CrossPromotionPlanModal } from "@/components/features/growth/ad-campaigns/cross-promotion-plan-modal";
import { CrossPromotionPlanCard } from "@/components/features/growth/ad-campaigns/cross-promotion-plan-card";
import { usePromotionAccess } from "@/components/features/growth/ad-campaigns/use-promotion-access";
import { publicationEditDetails } from "@/components/features/growth/ad-campaigns/cross-promotion-edit-changes";
import { Button, Modal } from "@/components/ui/v2/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { summarizeSaveReport } from "@/components/features/growth/ad-campaigns/cross-promotion-save-report";
import {
  accountsApi,
  currenciesApi,
  telegramAdSalesApi,
  telegramChannelNetworksApi,
  telegramChannelsApi,
  type Account,
} from "@/lib/api";
import {
  networkKeys,
  telegramChannelKeys,
  telegramPublicationScheduleKeys,
} from "@/lib/query-keys";
import {
  crossPromotionPlanKeys,
  crossPromotionPlansApi,
} from "@/lib/features/growth/cross-promotion-plans-api";
import {
  invalidateTelegramAdSaleReads,
  invalidateTelegramAdSalesDerivedQueries,
  telegramAdSalesKeys,
} from "@/lib/features/growth/telegram-ad-sales-query";

type PostEditorPlacement = { saleId: string; placementId: string };
type PastSlotAssignment = {
  saleId: string;
  placementId: string;
  channelTitle: string;
  slotDateLabel: string;
  posts: Array<{
    id: string;
    title: string;
    kind: "managed" | "telegram";
    status: string;
    dateValue: string;
  }>;
};

/** Opens the full existing editors; the calendar owns only event selection. */
type CalendarEditorProps = {
  event: TelegramPublicationPlanCalendarEvent | null;
  onClose: () => void;
  displayCurrency?: string;
};

export function PublicationCalendarEventEditor(props: CalendarEditorProps) {
  if (!props.event) return null;
  return <SelectedCalendarEventEditor key={`${props.event.kind}:${props.event.id}:${props.event.crossPromotionPlanId ?? ""}`} {...props} />;
}

function SelectedCalendarEventEditor({ event, onClose, displayCurrency }: CalendarEditorProps) {
  const queryClient = useQueryClient();
  const ru = useOptionalI18n()?.locale === "ru";
  const isAd = event?.kind === "AD";
  const isVp = event?.kind === "VP";
  const canEditVp = usePromotionAccess().edit;
  const [postEditorPlacement, setPostEditorPlacement] =
    useState<PostEditorPlacement | null>(null);
  const [postTitle, setPostTitle] = useState("");
  const [postText, setPostText] = useState("");
  const [postImages, setPostImages] = useState("");
  const [pastSlotAssignment, setPastSlotAssignment] =
    useState<PastSlotAssignment | null>(null);
  const [selectedPastPostId, setSelectedPastPostId] = useState("");
  const channelsQuery = useQuery({
    queryKey: telegramChannelKeys.select(),
    queryFn: () => telegramChannelsApi.select(),
    enabled: Boolean(event),
  });
  const networksQuery = useQuery({
    queryKey: networkKeys.options(),
    queryFn: telegramChannelNetworksApi.listOptions,
    enabled: isVp,
    staleTime: 24 * 60 * 60_000,
  });
  const planId = event?.crossPromotionPlanId;
  const plansQuery = useQuery({
    queryKey: crossPromotionPlanKeys.detail(planId ?? "missing"),
    queryFn: () => crossPromotionPlansApi.get(planId!),
    enabled: isVp && Boolean(planId),
    refetchOnMount: "always",
  });
  const saleId = isAd ? (event?.adSaleId ?? null) : null;
  const saleQuery = useQuery({
    queryKey: telegramAdSalesKeys.detail(saleId ?? "none", displayCurrency),
    queryFn: () => telegramAdSalesApi.getSale(saleId!, displayCurrency),
    enabled: Boolean(saleId),
    retry: false,
  });
  const { data: accounts = [] } = useQuery({
    queryKey: ["accounts"],
    queryFn: accountsApi.list,
    enabled: isAd,
  });
  const { data: settings } = useQuery({
    queryKey: ["currency-settings"],
    queryFn: currenciesApi.getSettings,
    enabled: isAd,
  });
  const { data: rates } = useQuery({
    queryKey: ["currency-rates-latest"],
    queryFn: currenciesApi.listLatestRates,
    enabled: isAd,
  });
  const productChannelIds = useMemo(
    () =>
      saleQuery.data
        ? [
            ...new Set(
              saleQuery.data.placements.map((item) => item.telegramChannelId),
            ),
          ]
        : [],
    [saleQuery.data],
  );
  const productsQuery = useQuery({
    queryKey: telegramAdSalesKeys.productsByChannels(productChannelIds),
    queryFn: () => telegramAdSalesApi.listProductsByChannels(productChannelIds),
    enabled: isAd && productChannelIds.length > 0,
    staleTime: 60_000,
  });
  const [plan, setPlan] = useState<CrossPromotionPlan | undefined>();
  if (!plan && plansQuery.isFetchedAfterMount && plansQuery.isSuccess && plansQuery.data) setPlan(plansQuery.data);
  const waitingForPlan = Boolean(planId) && !plan && (plansQuery.isFetching || !plansQuery.isFetchedAfterMount);
  const refreshCalendar = () =>
    queryClient.invalidateQueries({
      queryKey: telegramPublicationScheduleKeys.calendarRoot(),
    });
  const refreshPlan = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: crossPromotionPlanKeys.list("DIRECT_MUTUAL"),
      }),
      queryClient.invalidateQueries({
        queryKey: crossPromotionPlanKeys.list("OWN_CHANNELS"),
      }),
      queryClient.invalidateQueries({
        queryKey: crossPromotionPlanKeys.combined,
      }),
      ...(planId ? [queryClient.invalidateQueries({ queryKey: crossPromotionPlanKeys.detail(planId) })] : []),
      queryClient.invalidateQueries({ queryKey: telegramChannelKeys.lists() }),
      queryClient.invalidateQueries({
        queryKey: telegramChannelKeys.cardLists(),
      }),
      refreshCalendar(),
    ]);
  };
  const rescheduleJob = useCrossPromotionRescheduleJob();
  const publishNowJob = useCrossPromotionPublishNowJob();
  const publishPublicationNowJob = useCrossPromotionPublishPublicationNowJob();
  const updatePublicationsJob = useCrossPromotionUpdatePublicationsJob();
  const updateDetailsMutation = useMutation({
    mutationFn: (details: UpdateCrossPromotionPlanDetails) => {
      if (!plan) throw new Error(ru ? "Прямой обмен больше недоступен." : "Direct exchange is no longer available.");
      return crossPromotionPlansApi.updateDetails(plan.id, details);
    },
    onSuccess: refreshPlan,
  });
  const savePlanMutation = useMutation<
    unknown,
    Error,
    CreateCrossPromotionPlanPayload
  >({
    mutationFn: (payload: CreateCrossPromotionPlanPayload) => {
      if (!plan) throw new Error(ru ? "Прямой обмен больше недоступен." : "Direct exchange is no longer available.");
      return new Date(plan.scheduledAt).getTime() <= Date.now()
        ? crossPromotionPlansApi.updateCompleted(plan.id, payload)
        : rescheduleJob(plan.id, payload);
    },
    onSuccess: async (result) => {
      await refreshPlan();
      const report = summarizeSaveReport(
        (result as { saveReport?: CrossPromotionSaveReport } | undefined)
          ?.saveReport,
      );
      if (report.partial) return;
      onClose();
    },
  });
  const publishPlanMutation = useMutation({
    mutationFn: (payload: CreateCrossPromotionPlanPayload) => {
      if (!plan) throw new Error(ru ? "Прямой обмен больше недоступен." : "Direct exchange is no longer available.");
      return publishNowJob(plan.id, payload);
    },
    onSuccess: async () => {
      await refreshPlan();
      onClose();
    },
  });
  const updatePublicationMutation = useMutation({
    mutationFn: ({
      publicationId,
      payload,
    }: {
      publicationId: string;
      payload: CreateCrossPromotionPlanPayload;
    }) => {
      if (!plan) throw new Error(ru ? "Прямой обмен больше недоступен." : "Direct exchange is no longer available.");
      return updatePublicationsJob(plan.id, [publicationId], payload);
    },
    onSuccess: async () => {
      await refreshPlan();
      onClose();
    },
  });
  const replacePublicationMutation = useMutation({
    mutationFn: async ({
      publicationId,
      payload,
    }: {
      publicationId: string;
      payload: CreateCrossPromotionPlanPayload;
    }) => {
      if (!plan) throw new Error(ru ? "Прямой обмен больше недоступен." : "Direct exchange is no longer available.");
      // Saved first: the plan refuses other changes while the job runs.
      await crossPromotionPlansApi.updateDetails(plan.id, publicationEditDetails(plan, payload));
      return publishPublicationNowJob(plan.id, publicationId, payload);
    },
    onSuccess: onClose,
    onSettled: refreshPlan,
  });
  const saveDraftMutation = useMutation({
    mutationFn: ({
      draft,
      id,
    }: {
      draft: Record<string, unknown>;
      id?: string;
    }) => crossPromotionPlansApi.saveDraft(plan?.kind ?? "DIRECT_MUTUAL", draft, id),
    onSuccess: async () => {
      await refreshPlan();
      onClose();
    },
  });
  const setSelectedSaleId: Dispatch<SetStateAction<string | null>> = (next) => {
    const value = typeof next === "function" ? next(saleId) : next;
    if (!value) onClose();
  };
  const refreshSaleAfterMutation = async (id: string, channelIds: string[], finance = false) => {
    await Promise.all([
      invalidateTelegramAdSaleReads(queryClient, { saleId: id, lists: true }),
      invalidateTelegramAdSalesDerivedQueries(queryClient, {
        availability: true,
        analytics: true,
        finance,
        recognition: true,
        channelSummaries: true,
        channelIds,
      }),
      refreshCalendar(),
    ]);
  };
  if (isVp && !plan) return <Modal open title={ru?"ВП":"VP"} onClose={onClose} loading={waitingForPlan} allowCloseWhileLoading>
    {!waitingForPlan && <><p role="alert">{ru?"Не удалось загрузить ВП. Попробуйте ещё раз.":"Could not load the promotion. Try again."}</p>
      <Button onClick={()=>void plansQuery.refetch()}>{ru?"Повторить":"Retry"}</Button></>}
  </Modal>;
  if (isVp && plan && !canEditVp) return <Modal open title={ru?"ВП":"VP"} onClose={onClose}>
    <CrossPromotionPlanCard v2 plan={plan}/>
  </Modal>;
  if (isVp)
    return (
      <StableCalendarCrossPromotionModal
        key={plan ? plan.id : `loading:${event?.crossPromotionPlanId}`}
        plan={plan ?? null}
        open={Boolean(event)}
        channels={channelsQuery.data ?? []}
        networks={networksQuery.data ?? []}
        loading={
          channelsQuery.isLoading ||
          networksQuery.isLoading ||
          plansQuery.isLoading
        }
        saving={
          savePlanMutation.isPending ||
          publishPlanMutation.isPending ||
          updatePublicationMutation.isPending ||
          replacePublicationMutation.isPending ||
          updateDetailsMutation.isPending ||
          saveDraftMutation.isPending
        }
        onClose={onClose}
        onUpdateDetails={(details)=>updateDetailsMutation.mutateAsync(details)}
        onApplyPublicationEdits={async (ids,payload)=>{
          if (!plan) throw new Error(ru ? "Прямой обмен больше недоступен." : "Direct exchange is no longer available.");
          try {
            await crossPromotionPlansApi.updateDetails(plan.id,publicationEditDetails(plan,payload));
            if (ids.length) await updatePublicationsJob(plan.id,ids,payload);
            onClose();
          } finally { await refreshPlan(); }
        }}
        onSubmit={(payload) => savePlanMutation.mutateAsync(payload)}
        onReplaceAndPublishNow={(payload) =>
          publishPlanMutation.mutateAsync(payload)
        }
        onUpdatePublicationInTelegram={(publicationId, payload) =>
          updatePublicationMutation.mutateAsync({ publicationId, payload })
        }
        onReplacePublicationAndPublishNow={(publicationId, payload) =>
          replacePublicationMutation.mutateAsync({ publicationId, payload })
        }
        onSaveDraft={(draft, id) =>
          saveDraftMutation.mutateAsync({ draft, id })
        }
      />
    );
  if (!isAd || !saleId) return null;
  return (
    <>
      <AdSalesSaleDetailsDialog
        selectedSale={saleQuery.data ?? null}
        selectedSaleId={saleId}
        setSelectedSaleId={setSelectedSaleId}
        accounts={accounts as Account[]}
        channels={channelsQuery.data ?? []}
        productsByChannelId={productsQuery.data ?? {}}
        settings={settings}
        rates={rates}
        queryClient={queryClient}
        setPostEditorPlacement={setPostEditorPlacement}
        setPostTitle={setPostTitle}
        setPostText={setPostText}
        setPostImages={setPostImages}
        refreshSaleAfterMutation={refreshSaleAfterMutation}
      />
      <AdSalesPostLinkDialogs
        pastSlotAssignment={pastSlotAssignment}
        setPastSlotAssignment={setPastSlotAssignment}
        selectedPastPostId={selectedPastPostId}
        setSelectedPastPostId={setSelectedPastPostId}
        postEditorPlacement={postEditorPlacement}
        setPostEditorPlacement={setPostEditorPlacement}
        postTitle={postTitle}
        setPostTitle={setPostTitle}
        postText={postText}
        setPostText={setPostText}
        postImages={postImages}
        setPostImages={setPostImages}
        queryClient={queryClient}
      />
    </>
  );
}

type StableCalendarCrossPromotionModalProps = Omit<
  ComponentProps<typeof CrossPromotionPlanModal>,
  "initial" | "kind" | "mode"
> & { plan: CrossPromotionPlan | null };

function StableCalendarCrossPromotionModal({ plan, ...props }: StableCalendarCrossPromotionModalProps) {
  const [initial] = useState(plan);
  return (
    <CrossPromotionPlanModal
      {...props}
      kind={initial?.kind ?? "DIRECT_MUTUAL"}
      initial={initial}
      mode="edit"
    />
  );
}
