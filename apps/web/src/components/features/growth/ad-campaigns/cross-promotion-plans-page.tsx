"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type {
  CreateCrossPromotionPlanPayload,
  AddCrossPromotionPendingPublicationPayload,
  UpdateCrossPromotionPlanDetails,
  CrossPromotionPlan,
  CrossPromotionPendingPlacement,
  CrossPromotionPlanKind,
  MutualPromotionFolderListStatus,
} from "@telegram-system/shared";
import { useCreateRequest, type CreateSlot } from "@/hooks/use-create-request";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { useAuth } from "@/hooks/use-auth";
import { useRememberedTab } from "@/hooks/use-remembered-tab";
import { promosApi } from "@/lib/api";
import { telegramChannelKeys, telegramPublicationScheduleKeys } from "@/lib/query-keys";
import { crossPromotionPlanKeys, crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import { mutualPromotionFoldersApi } from "@/lib/features/growth/mutual-promotion-folders-api";
import { mutualPromotionFolderKeys } from "@/lib/query-keys";
import { AppShell } from "@/components/layout/app-shell";
import {
  Button,
  EmptyState,
  ErrorState,
  ConfirmDeleteModal,
  LoadingState,
  PageHeader,
} from "@/components/ui/primitives";
import { CrossPromotionPlanModal } from "./cross-promotion-plan-modal";
import { publicationEditDetails } from "./cross-promotion-edit-changes";
import { BackgroundModalMount } from "@/providers/background-modal-provider";
import { ConfirmActionModal } from "@/components/ui/confirm-action-modal";
import { PendingPublicationModal } from "./pending-publication-modal";
import { PendingPartnerModal } from "./pending-partner-modal";
import { CrossPromotionPlanCard } from "./cross-promotion-plan-card";
import { reconcileMutualPromotionFolder } from "./mutual-promotion/mutual-promotion-finance-cache";
import { MutualPromotionFolderCard } from "./mutual-promotion/mutual-promotion-folder-card";
import { PromoFormModal } from "./promo-form-modal";
import { usePromotionAccess } from "./use-promotion-access";
import { AdsHeaderActions } from "./ads-header-actions";
import { adsSectionHeader } from "./ads-section-header";
import {
  useCrossPromotionPublishNowJob,
  useCrossPromotionPublishPublicationNowJob,
  useCrossPromotionUpdatePublicationsJob,
  useCrossPromotionRemovalJob,
  useCrossPromotionResumeJob,
} from "./use-cross-promotion-schedule-job";
import { useAppToast } from "@/providers/toast-provider";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { useSendPublicationConfirmation } from "../use-send-publication-confirmation";
import {
  CrossPromotionPlanStatusTabs,
  CROSS_PROMOTION_PLAN_TABS,
  plansForCrossPromotionTab,
  type CrossPromotionPlanTab,
} from "./cross-promotion-plan-status-tabs";

import { PromotionTypeBadge, type PromotionKind } from "./cross-promotion-create-steps";

import type { PromotionFolderFlow } from "./mutual-promotion/mutual-promotion-folder-modals";

import { PromotionKindWindow, usePromotionPlanWindow } from "./use-promotion-plan-window";
import { useUiText } from "@/i18n/ui-text";
import { useWorkspaceTimezone } from "@/hooks/use-workspace-timezone";
import { pendingPlacementLabel } from "./pending-placement-label";
import { matchesPendingPublication } from "./pending-publication-result";
import { safeApiErrorMessage } from "@/i18n/error-localization";

const EMPTY_TAB: Record<CrossPromotionPlanTab, string> = {
  DRAFT: "No draft promotions.",
  ACTIVE: "No active promotions.",
  SCHEDULED: "No scheduled promotions.",
  COMPLETED: "No completed promotions.",
};

const FolderModals = dynamic(() =>
  import("./mutual-promotion/mutual-promotion-folder-modals").then((module) => module.MutualPromotionFolderModals),
);

class PromotionWorkspaceChangedError extends Error {}

export function CrossPromotionPlansPage({
  kind,
  sectionTabs,
}: {
  kind: CrossPromotionPlanKind;
  sectionTabs: ReactNode;
}) {
  return <AppShell><CrossPromotionPlansContent kind={kind} sectionTabs={sectionTabs} /></AppShell>;
}

function CrossPromotionPlansContent({
  kind,
  sectionTabs,
}: {
  kind: CrossPromotionPlanKind;
  sectionTabs: ReactNode;
}) {
  const tx = useUiText();
  const access = usePromotionAccess();
  const timezone = useWorkspaceTimezone();
  const searchParams = useSearchParams();
  const displayCurrency = useFinanceValuationCurrency();
  const i18n = useOptionalI18n();
  const requestedPlanId = searchParams.get("planId");
  const openedPlanIdRef = useRef<string | null>(null);
  const qc = useQueryClient();
  const refreshCalendar = () =>
    qc.invalidateQueries({
      queryKey: telegramPublicationScheduleKeys.calendarRoot(),
    });
  const { pushToast } = useAppToast();
  const resumeJob = useCrossPromotionResumeJob();
  const removalJob = useCrossPromotionRemovalJob();
  const publishNowJob = useCrossPromotionPublishNowJob();
  const publishPublicationNowJob = useCrossPromotionPublishPublicationNowJob();
  const updatePublicationsJob = useCrossPromotionUpdatePublicationsJob();
  const [folderFlow, setFolderFlow] = useState<PromotionFolderFlow | null>(() => {
    const folderId = searchParams.get("folderId");
    if (folderId) return { kind: "detail", folderId };
    return searchParams.get("mode") === "folders" && searchParams.get("create") === "1"
      ? { kind: "create" }
      : null;
  });
  const [choosingKind, setChoosingKind] = useState(false);
  const [selectedCreationKind, setSelectedCreationKind] = useState<PromotionKind>("DIRECT_MUTUAL");
  // Undefined lets the window offer its unfinished drafts itself.
  const [initialDraftId, setInitialDraftId] = useState<string | null | undefined>(null);
  const v2 = useIsV2();
  const [open, setOpen] = useState(false);
  const [modalKind, setModalKind] = useState(kind);
  const [editingPlan, setEditingPlan] = useState<CrossPromotionPlan | null>(null);
  const [slot, setSlot] = useState<CreateSlot | null>(null);
  /** v2: the type is a tab of the window, not a question before it. */
  const openKind = (next: PromotionKind) => {
    setInitialDraftId(undefined);
    setOpen(next !== "FOLDER");
    setFolderFlow(next === "FOLDER" ? { kind: "create" } : null);
    if (next !== "FOLDER") setModalKind(next);
  };
  const startCreation = (next: PromotionKind = "DIRECT_MUTUAL", from: CreateSlot | null = null) => {
    setSlot(from);
    setEditingPlan(null);
    if (v2) return openKind(next);
    setSelectedCreationKind(next);
    setChoosingKind(true);
  };
  useCreateRequest(["mutual-promotion", "own-channels"], (requested, from) => {
    const own = requested === "own-channels";
    startCreation(own ? "OWN_CHANNELS" : "DIRECT_MUTUAL", from);
    if (v2 || !own) return;
    // The kind is already chosen; "Back" still leads to the choice and its drafts.
    setChoosingKind(false);
    setInitialDraftId(null);
    setModalKind("OWN_CHANNELS");
    setOpen(true);
  }, access.create);
  const returnToKindChoice = () => {
    setOpen(false);
    setFolderFlow(null);
    setChoosingKind(true);
  };
  const openCreation = (draftId: string | null) => {
    setChoosingKind(false);
    if (selectedCreationKind === "FOLDER") {
      setFolderFlow({ kind: "create", initialDraftId: draftId });
      return;
    }
    setInitialDraftId(draftId);
    setModalKind(selectedCreationKind);
    setOpen(true);
  };
  const [deletePlan, setDeletePlan] = useState<CrossPromotionPlan | null>(null);
  const [pendingToDismiss, setPendingToDismiss] = useState<{ plan: CrossPromotionPlan; pending: CrossPromotionPendingPlacement } | null>(null);
  const [pendingToComplete, setPendingToComplete] = useState<{ plan: CrossPromotionPlan; pending: CrossPromotionPendingPlacement; workspaceId?: string } | null>(null);
  const [previewPromoId, setPreviewPromoId] = useState<string | null>(null);
  const { workspace: authWorkspace } = useAuth();
  const [planTab, setPlanTab] = useRememberedTab({
    scope: `ads-plans-${kind}`,
    workspaceId: authWorkspace?.id,
    allowedValues: CROSS_PROMOTION_PLAN_TABS,
    defaultValue: "ACTIVE",
  });
  const plansQuery = useQuery({
    queryKey: crossPromotionPlanKeys.combined,
    queryFn: crossPromotionPlansApi.listAll,
  });
  const folderStatus: MutualPromotionFolderListStatus = planTab === "DRAFT" ? "ACTIVE" : planTab;
  const folderListParams = { pageSize: 12, status: folderStatus, displayCurrency };
  const foldersQuery = useInfiniteQuery({
    queryKey: [...mutualPromotionFolderKeys.list(folderListParams), "feed"],
    queryFn: ({ pageParam }) => mutualPromotionFoldersApi.list({ ...folderListParams, page: pageParam }),
    initialPageParam: 1,
    placeholderData: undefined,
    staleTime: 0,
    getNextPageParam: ({ pagination }) => pagination.hasNextPage ? pagination.page + 1 : undefined,
    enabled: planTab !== "DRAFT",
  });
  useEffect(() => {
    if (!access.edit || !requestedPlanId || openedPlanIdRef.current === requestedPlanId) return;
    const plan = plansQuery.data?.find((item) => item.id === requestedPlanId);
    if (!plan) return;
    openedPlanIdRef.current = requestedPlanId;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setEditingPlan(plan);
      setModalKind(plan.kind);
      setOpen(true);
    });
    return () => {
      cancelled = true;
    };
  }, [access.edit, plansQuery.data, requestedPlanId]);
  const previewPromoQuery = useQuery({
    queryKey: ["promos", "preview", previewPromoId],
    queryFn: () => promosApi.get(previewPromoId!),
    enabled: Boolean(previewPromoId),
  });
  const closePlan = () => {
    setOpen(false);
    setEditingPlan(null);
  };
  const { channelsQuery, networksQuery, networksLoading, runPlanAction, saveMutation, saveDraftMutation } =
    usePromotionPlanWindow({ open, modalKind, alsoChannels: Boolean(previewPromoId || pendingToComplete?.pending.side === "PARTNER"), onSaved: closePlan });
  const updateDetailsMutation = useMutation({
    mutationFn: (details: UpdateCrossPromotionPlanDetails) => {
      if (!editingPlan) throw new Error("Promotion is not available");
      return crossPromotionPlansApi.updateDetails(editingPlan.id, details);
    },
    onSuccess: (plan) => {
      qc.setQueryData<CrossPromotionPlan[]>(
        crossPromotionPlanKeys.combined,
        (current) =>
          current?.map((item) => (item.id === plan.id ? plan : item)) ?? [],
      );
      setEditingPlan(plan);
      setOpen(false);
      void refreshCalendar();
    },
  });
  const replaceAndPublishNowMutation = useMutation({
    mutationFn: async (payload: CreateCrossPromotionPlanPayload) => {
      if (!editingPlan) throw new Error("Promotion is not available");
      return publishNowJob(editingPlan.id, payload);
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: crossPromotionPlanKeys.combined }),
        qc.invalidateQueries({ queryKey: telegramChannelKeys.lists() }),
        qc.invalidateQueries({ queryKey: telegramChannelKeys.cardLists() }),
        refreshCalendar(),
      ]);
      setOpen(false);
      setEditingPlan(null);
    },
  });
  const updatePublicationMutation = useMutation({
    mutationFn: async ({
      publicationId,
      payload,
    }: {
      publicationId: string;
      payload: CreateCrossPromotionPlanPayload;
    }) => {
      if (!editingPlan) throw new Error("Promotion is not available");
      return updatePublicationsJob(editingPlan.id, [publicationId], payload);
    },
    onSuccess: async () => {
      // The job holds the new content now: a second press would start over.
      setOpen(false);
      setEditingPlan(null);
      await Promise.all([
        qc.invalidateQueries({ queryKey: crossPromotionPlanKeys.combined }),
        refreshCalendar(),
      ]);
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
      if (!editingPlan) throw new Error("Promotion is not available");
      // Saved first: the plan refuses other changes while the job runs.
      await crossPromotionPlansApi.updateDetails(editingPlan.id, publicationEditDetails(editingPlan, payload));
      return publishPublicationNowJob(editingPlan.id, publicationId, payload);
    },
    onSuccess: async () => {
      setOpen(false);
      setEditingPlan(null);
    },
    onSettled: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: crossPromotionPlanKeys.combined }),
        qc.invalidateQueries({ queryKey: telegramChannelKeys.lists() }),
        qc.invalidateQueries({ queryKey: telegramChannelKeys.cardLists() }),
        refreshCalendar(),
      ]);
    },
  });
  const updatePublicationChannelMutation = useMutation({
    mutationFn: ({
      publicationId,
      channelId,
      payload,
    }: {
      publicationId: string;
      channelId: string;
      payload: CreateCrossPromotionPlanPayload;
    }) => {
      if (!editingPlan) throw new Error("Promotion is not available");
      return crossPromotionPlansApi.updatePublicationChannelSchedule(
        editingPlan.id,
        publicationId,
        channelId,
        payload,
      );
    },
    onSuccess: async (plan) => {
      setEditingPlan(plan);
      await Promise.all([
        qc.invalidateQueries({ queryKey: crossPromotionPlanKeys.combined }),
        refreshCalendar(),
      ]);
    },
  });
  const replacePublicationChannelMutation = useMutation({
    mutationFn: ({
      publicationId,
      channelId,
      payload,
    }: {
      publicationId: string;
      channelId: string;
      payload: CreateCrossPromotionPlanPayload;
    }) => {
      if (!editingPlan) throw new Error("Promotion is not available");
      return crossPromotionPlansApi.replacePublicationChannelSchedule(
        editingPlan.id,
        publicationId,
        channelId,
        payload,
      );
    },
    onSuccess: async (plan) => {
      setEditingPlan(plan);
      await Promise.all([
        qc.invalidateQueries({ queryKey: crossPromotionPlanKeys.combined }),
        refreshCalendar(),
      ]);
    },
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => removalJob(id),
    // The card shows the job at work and goes when the job has ended.
    onSuccess: (job, id) => {
      qc.setQueryData<CrossPromotionPlan[]>(
        crossPromotionPlanKeys.combined,
        (current) => job.status === "SUCCEEDED"
          ? current?.filter((plan) => plan.id !== id)
          : current?.map((plan) => plan.id === id ? { ...plan, activeJob: job } : plan),
      );
    },
    // Progress and outcome are the job's toast; a refusal has only this.
    onError: (error) => pushToast(error.message, "error"),
  });
  const dismissPendingMutation = useMutation({
    mutationFn: ({ plan, pending }: { plan: CrossPromotionPlan; pending: CrossPromotionPendingPlacement }) => crossPromotionPlansApi.dismissPending(plan.id, pending.id, tx("Publication removed")),
    onMutate: async () => { await qc.cancelQueries({ queryKey: crossPromotionPlanKeys.combined }); },
    onSuccess: (plan) => {
      qc.setQueryData<CrossPromotionPlan[]>(crossPromotionPlanKeys.combined, (current) => current?.map((item) => item.id === plan.id ? plan : item));
      qc.setQueryData<CrossPromotionPlan>(crossPromotionPlanKeys.detail(plan.id), (current) => current ? plan : current);
    },
    onSettled: () => { void qc.invalidateQueries({ queryKey: crossPromotionPlanKeys.combined }); },
  });
  const completePendingMutation = useMutation({
    mutationFn: ({ selection, payload }: { selection: NonNullable<typeof pendingToComplete>; payload: AddCrossPromotionPendingPublicationPayload }) => {
      if (selection.workspaceId && selection.workspaceId !== authWorkspace?.id) throw new PromotionWorkspaceChangedError();
      return selection.workspaceId
        ? crossPromotionPlansApi.completePending(selection.plan.id, selection.pending.id, payload, selection.workspaceId)
        : crossPromotionPlansApi.completePending(selection.plan.id, selection.pending.id, payload);
    },
    onMutate: async () => { await qc.cancelQueries({ queryKey: crossPromotionPlanKeys.combined }); },
    onSuccess: (plan, { selection, payload }) => {
      qc.setQueryData<CrossPromotionPlan[]>(crossPromotionPlanKeys.combined, (current) => current?.map((item) => item.id === plan.id ? plan : item));
      qc.setQueryData<CrossPromotionPlan>(crossPromotionPlanKeys.detail(plan.id), (current) => current ? plan : current);
      if (matchesPendingPublication(plan, selection.pending.id, payload)) pushToast(tx(selection.pending.side === "PARTNER" ? "Post added" : "Publication scheduled"), "success");
      else pushToast(tx("The saved result differs from the request. Check the promotion."), "info");
    },
    onError: (error, { selection }) => {
      const fallback = selection.pending.side === "PARTNER" ? tx("Could not add post.") : tx("Could not schedule publication.");
      const message = error instanceof PromotionWorkspaceChangedError
        ? tx("Switch back to the original workspace to submit this promotion.")
        : i18n ? safeApiErrorMessage(error, i18n.locale, i18n.t, fallback) : fallback;
      pushToast(message, "error");
    },
    onSettled: () => { void qc.invalidateQueries({ queryKey: crossPromotionPlanKeys.combined }); void refreshCalendar(); },
  });
  const submitPending = async (selection: NonNullable<typeof pendingToComplete>, payload: AddCrossPromotionPendingPublicationPayload) => {
    const saved = await completePendingMutation.mutateAsync({ selection, payload });
    if (!matchesPendingPublication(saved, selection.pending.id, payload)) throw new Error("Saved publication differs from the request");
  };
  const resumeMutation = useMutation({
    mutationFn: (plan: CrossPromotionPlan) => resumeJob(plan.id),
    // Progress and outcome are the job's toast; a refusal has only this.
    onError: (error) => pushToast(error.message, "error"),
    onSettled: () =>
      qc.invalidateQueries({ queryKey: crossPromotionPlanKeys.combined }),
  });
  const sendToBotMutation = useSendPublicationConfirmation(crossPromotionPlansApi.sendToBot);
  const refreshFolderLinks = useMutation({
    mutationFn: (id: string) => mutualPromotionFoldersApi.refreshInviteLinkData(id),
    onSuccess: (folder) => reconcileMutualPromotionFolder(qc, folder),
  });
  const header = adsSectionHeader("mutual-promotion", v2 && i18n?.locale === "ru");
  // A promotion is its own scheduling and tracking record. Do not collapse
  // records that happen to share an advertiser or partner channels: doing so
  // hides real placements behind an "Integrations" list.
  const plans = plansQuery.data ?? [];
  const visiblePlans = plansForCrossPromotionTab(plans, planTab);
  const folderPages = foldersQuery.data?.pages ?? [];
  const visibleFolders = planTab === "DRAFT" ? [] : Array.from(new Map(
    folderPages.flatMap(({ items }) => items.map((folder) => [folder.id, folder] as const)),
  ).values());
  const entries = [
    ...visibleFolders.map((folder) => ({ folder, date: folder.closedAt ?? folder.endsAt })),
    ...visiblePlans.map((plan) => ({
      plan, date: (plan.status === "COMPLETED" ? plan.trackingEndsAt : plan.updatedAt) ?? plan.scheduledAt,
    })),
  ];
  if (planTab === "COMPLETED") entries.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  const loading = plansQuery.isLoading || (planTab !== "DRAFT" && foldersQuery.isLoading);
  return (
    <>
      <PageHeader
        title={tx(header.title)}
        subtitle={header.subtitle && tx(header.subtitle)}
        action={
          <AdsHeaderActions>
            {access.create ? <Button
              onClick={() => startCreation()}
            >
              <Plus size={16} /> {tx(header.actionLabel)}
            </Button> : null}
          </AdsHeaderActions>
        }
      />
      {sectionTabs}
      <CrossPromotionPlanStatusTabs
        v2={v2}
        plans={plans}
        folderCounts={folderPages[0]?.statusCounts}
        value={planTab}
        onChange={setPlanTab}
        ariaLabel={tx("Promotion status")}
      />
      <div className="mt-4">
        {refreshFolderLinks.isError ? <ErrorState text={tx("Could not refresh the folder invite links.")} /> : null}
        {plansQuery.isError ? <ErrorState text={tx("Could not load promotion placements.")} /> : null}
        {planTab !== "DRAFT" && foldersQuery.isError ? (
          <ErrorState text={tx("Could not load promotion folders.")} />
        ) : null}
        {loading ? <LoadingState /> : null}
        {!entries.length ? (
          !loading && !plansQuery.isError && (planTab === "DRAFT" || !foldersQuery.isError) ? (
            <EmptyState
              text={planTab === "ACTIVE"
                ? i18n?.t("ads.no_active_promotions") ?? tx("No active promotions.")
                : tx(EMPTY_TAB[planTab])}
            />
          ) : null
        ) : (
          <div className={planTab === "COMPLETED" ? "grid items-start gap-3 xl:grid-cols-2" : "columns-1 gap-3 xl:columns-2"}>
            {entries.map((entry) => {
              if ("folder" in entry) {
                const { folder } = entry;
                return (
                  <div key={`folder:${folder.id}`} className="mb-3 break-inside-avoid">
                    <MutualPromotionFolderCard
                      folder={folder}
                      typeBadge={<PromotionTypeBadge kind="FOLDER" />}
                      onOpen={() => setFolderFlow({ kind: "detail", folderId: folder.id, title: folder.title })}
                      onDelete={!access.remove ? undefined : () => setFolderFlow({ kind: "delete", folderId: folder.id, title: folder.title })}
                      onRefreshInviteLinks={!access.edit ? undefined : () => refreshFolderLinks.mutate(folder.id)}
                      refreshingInviteLinks={
                        refreshFolderLinks.isPending && refreshFolderLinks.variables === folder.id
                      }
                    />
                  </div>
                );
              }
              const { plan } = entry;
              return (
                <div key={plan.id} className="mb-3 break-inside-avoid">
                  <CrossPromotionPlanCard
                    v2={v2}
                    plan={plan}
                    onEdit={!access.edit ? undefined : (source) => {
                      setEditingPlan(source);
                      setModalKind(source.kind);
                      setOpen(true);
                    }}
                    onDelete={access.remove ? () => setDeletePlan(plan) : undefined}
                    onResume={!access.schedule ? undefined : (source) => !resumeMutation.isPending && resumeMutation.mutate(source)}
                    onSendToBot={!access.edit ? undefined : (source) => sendToBotMutation.mutate(source.id)}
                    sendingToBot={sendToBotMutation.isPending}
                    onOpenPromo={access.editPromo ? setPreviewPromoId : undefined}
                    onDismissPending={!access.edit ? undefined : (pending) => setPendingToDismiss({ plan, pending })}
                    onCompletePending={!access.edit ? undefined : (pending) => setPendingToComplete({ plan, pending, workspaceId: authWorkspace?.id })}
                    canSchedule={access.schedule}
                  />
                </div>
              );
            })}
          </div>
        )}
        {planTab !== "DRAFT" && foldersQuery.hasNextPage ? (
          <Button
            className="mt-4"
            variant="secondary"
            disabled={foldersQuery.isFetching}
            onClick={() => void foldersQuery.fetchNextPage()}
          >
            {i18n?.t("ads.load_more_folders") ?? tx("Load more folders")}
          </Button>
        ) : null}
      </div>
      <PromotionKindWindow open={choosingKind} kind={selectedCreationKind} onSelect={setSelectedCreationKind}
        onOpen={openCreation} onClose={() => setChoosingKind(false)} />
      {folderFlow && (folderFlow.kind === "detail" || (folderFlow.kind === "create" ? access.create : access.remove)) ? (
        <FolderModals
          key={folderFlow.kind === "create" ? "create" : `${folderFlow.kind}:${folderFlow.folderId}`}
          flow={folderFlow}
          onClose={() => setFolderFlow(null)}
          onBack={folderFlow.kind === "create" ? returnToKindChoice : undefined}
          onKind={folderFlow.kind === "create" ? openKind : undefined}
        />
      ) : null}
      <BackgroundModalMount
        id={`vp:${typeof window === "undefined" ? "" : localStorage.getItem("selected-workspace-id") ?? ""}:${editingPlan?.id ?? modalKind}`}
        open={open && !folderFlow}
        onClose={() => { setOpen(false); setEditingPlan(null); }}
      >
      <CrossPromotionPlanModal
        open={open && !folderFlow}
        kind={modalKind}
        onBack={!editingPlan ? returnToKindChoice : undefined}
        onKind={openKind}
        initial={editingPlan}
        initialDraftId={editingPlan ? undefined : initialDraftId}
        slot={slot}
        mode={editingPlan ? "edit" : "create"}
        channels={channelsQuery.data ?? []}
        networks={networksQuery.data ?? []}
        networkOptionsState={networksLoading ? "refreshing" : networksQuery.isError ? "unavailable" : undefined}
        loading={channelsQuery.isLoading}
        saving={
          saveMutation.isPending ||
          updateDetailsMutation.isPending ||
          replaceAndPublishNowMutation.isPending ||
          updatePublicationMutation.isPending ||
          replacePublicationMutation.isPending ||
          updatePublicationChannelMutation.isPending ||
          replacePublicationChannelMutation.isPending
        }
        onClose={() => {
          setOpen(false);
          setEditingPlan(null);
        }}
        onSubmit={(payload, workspaceId) => runPlanAction(() => saveMutation.mutateAsync({ payload, workspaceId, plan: editingPlan }))}
        onReplaceAndPublishNow={(payload) => runPlanAction(() => replaceAndPublishNowMutation.mutateAsync(payload))}
        onUpdatePublicationInTelegram={(publicationId, payload) =>
          runPlanAction(() => updatePublicationMutation.mutateAsync({ publicationId, payload }))
        }
        onReplacePublicationAndPublishNow={(publicationId, payload) =>
          runPlanAction(() => replacePublicationMutation.mutateAsync({ publicationId, payload }))
        }
        onUpdatePublicationChannelSchedule={(publicationId, channelId, payload) =>
          updatePublicationChannelMutation.mutateAsync({
            publicationId,
            channelId,
            payload,
          })
        }
        onReplacePublicationChannelSchedule={(publicationId, channelId, payload) =>
          replacePublicationChannelMutation.mutateAsync({
            publicationId,
            channelId,
            payload,
          })
        }
        onSaveDraft={(draft, id) => saveDraftMutation.mutateAsync({ draft, id })}
        onApplyPublicationEdits={async (ids, payload) => {
          if (!editingPlan) throw new Error("Promotion is not available");
          try {
            // Saved first: the plan refuses other changes while the job runs.
            // Called directly, so a refused job leaves the form open.
            await crossPromotionPlansApi.updateDetails(editingPlan.id, publicationEditDetails(editingPlan,payload));
            if (ids.length) await updatePublicationsJob(editingPlan.id, ids, payload);
            setOpen(false);
            setEditingPlan(null);
          } finally {
            await Promise.all([qc.invalidateQueries({ queryKey: crossPromotionPlanKeys.combined }), refreshCalendar()]);
          }
        }}
        onUpdateDetails={(details) => updateDetailsMutation.mutateAsync(details)}
      />
      </BackgroundModalMount>
      <PromoFormModal
        open={Boolean(previewPromoQuery.data)}
        title={tx("Edit Promo")}
        initial={previewPromoQuery.data}
        channels={channelsQuery.data ?? []}
        onClose={() => setPreviewPromoId(null)}
        onSubmit={async (payload) => {
          const promo = previewPromoQuery.data;
          if (!promo) return;
          await promosApi.update(promo.id, payload);
          await Promise.all([
            qc.invalidateQueries({ queryKey: ["promos"] }),
            qc.invalidateQueries({
              queryKey: crossPromotionPlanKeys.combined,
            }),
          ]);
          setPreviewPromoId(null);
        }}
      />
      <ConfirmDeleteModal
        open={Boolean(deletePlan)}
        onClose={() => setDeletePlan(null)}
        entityName={deletePlan?.title ?? tx("mutual promotion")}
        description={tx("Linked scheduled or published Telegram posts will be removed before this promotion is deleted.")}
        onConfirm={async () => {
          if (deletePlan) await deleteMutation.mutateAsync(deletePlan.id);
          // Not "Deleted" yet: the job tells when it is.
          return false;
        }}
      />
      <ConfirmActionModal
        open={Boolean(pendingToDismiss)}
        onClose={() => setPendingToDismiss(null)}
        entityName={pendingToDismiss ? `${pendingToDismiss.plan.title} · ${pendingPlacementLabel(pendingToDismiss.plan, pendingToDismiss.pending, tx, timezone)}` : ""}
        label={tx("No longer needed")}
        description={tx("The pending publication will be removed without creating a post.")}
        onConfirm={async () => { if (pendingToDismiss) await dismissPendingMutation.mutateAsync(pendingToDismiss); }}
      />
      {pendingToComplete && (pendingToComplete.pending.side === "PARTNER"
        ? <PendingPartnerModal key={pendingToComplete.pending.id} plan={pendingToComplete.plan} pending={pendingToComplete.pending} channels={channelsQuery.data ?? []}
          onClose={() => setPendingToComplete(null)} onSubmit={(payload) => submitPending(pendingToComplete, payload)} />
        : <PendingPublicationModal key={pendingToComplete.pending.id} plan={pendingToComplete.plan} pending={pendingToComplete.pending} timezone={timezone}
          onClose={() => setPendingToComplete(null)} onSubmit={(payload) => submitPending(pendingToComplete, payload)} />)}
    </>
  );
}
