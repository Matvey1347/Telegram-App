"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { summarizeSaveReport } from "./cross-promotion-save-report";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type {
  CreateCrossPromotionPlanPayload,
  UpdateCrossPromotionPlanDetails,
  CrossPromotionPlan,
  CrossPromotionPlanKind,
  MutualPromotionFolderListStatus,
} from "@telegram-system/shared";
import { useCreateRequest, type CreateSlot } from "@/hooks/use-create-request";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { useAuth } from "@/hooks/use-auth";
import { useRememberedTab } from "@/hooks/use-remembered-tab";
import { promosApi, telegramChannelNetworksApi, telegramChannelsApi } from "@/lib/api";
import { networkKeys, telegramChannelKeys, telegramPublicationScheduleKeys } from "@/lib/query-keys";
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
  Modal,
} from "@/components/ui/primitives";
import { CrossPromotionPlanModal } from "./cross-promotion-plan-modal";
import { BackgroundModalMount } from "@/providers/background-modal-provider";
import { CrossPromotionPlanCard } from "./cross-promotion-plan-card";
import { reconcileMutualPromotionFolder } from "./mutual-promotion/mutual-promotion-finance-cache";
import { MutualPromotionFolderCard } from "./mutual-promotion/mutual-promotion-folder-card";
import { PromoFormModal } from "./promo-form-modal";
import { AdsHeaderActions } from "./ads-header-actions";
import { adsSectionHeader } from "./ads-section-header";
import { crossPromotionSavePath } from "./cross-promotion-plan-save-mode";
import {
  useCrossPromotionRescheduleJob,
  useCrossPromotionPublishNowJob,
  useCrossPromotionUpdatePublicationsJob,
  useCrossPromotionResumeJob,
  useCrossPromotionScheduleJob,
} from "./use-cross-promotion-schedule-job";
import { useAppToast } from "@/providers/toast-provider";
import { useModalAction } from "@/hooks/use-modal-action";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { useSendPublicationConfirmation } from "../use-send-publication-confirmation";
import {
  CrossPromotionPlanStatusTabs,
  CROSS_PROMOTION_PLAN_TABS,
  plansForCrossPromotionTab,
  type CrossPromotionPlanTab,
} from "./cross-promotion-plan-status-tabs";

import { CrossPromotionKindChoice, PromotionTypeBadge, type PromotionKind } from "./cross-promotion-create-steps";

import type { PromotionFolderFlow } from "./mutual-promotion/mutual-promotion-folder-modals";

import { CrossPromotionDraftChooser } from "./cross-promotion-draft-chooser";

const FolderModals = dynamic(() =>
  import("./mutual-promotion/mutual-promotion-folder-modals").then((module) => module.MutualPromotionFolderModals),
);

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
  const planAction = useModalAction();
  const deleteAction = useModalAction();
  const scheduleJob = useCrossPromotionScheduleJob();
  const resumeJob = useCrossPromotionResumeJob();
  const rescheduleJob = useCrossPromotionRescheduleJob();
  const publishNowJob = useCrossPromotionPublishNowJob();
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
  });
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
    if (!requestedPlanId || openedPlanIdRef.current === requestedPlanId) return;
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
  }, [plansQuery.data, requestedPlanId]);
  const channelsQuery = useQuery({
    queryKey: telegramChannelKeys.select(),
    queryFn: () => telegramChannelsApi.select(),
    enabled: open || Boolean(previewPromoId),
  });
  const networksQuery = useQuery({
    queryKey: networkKeys.options(),
    queryFn: telegramChannelNetworksApi.listOptions,
    enabled: open,
    staleTime: 24 * 60 * 60_000,
  });
  const previewPromoQuery = useQuery({
    queryKey: ["promos", "preview", previewPromoId],
    queryFn: () => promosApi.get(previewPromoId!),
    enabled: Boolean(previewPromoId),
  });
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
          i18n?.t("telegramPosts.saveReport.partial", { failed: report.failed, total: report.total }) ??
            `Telegram did not confirm ${report.failed} of ${report.total} channel changes.`,
          "error",
        );
        return;
      }
      setOpen(false);
      setEditingPlan(null);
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
      setOpen(false);
      setEditingPlan(null);
    },
  });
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
      return crossPromotionPlansApi.replacePublicationAndPublishNow(
        editingPlan.id,
        publicationId,
        payload,
        () => undefined,
      );
    },
    onSuccess: async () => {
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
    mutationFn: (id: string) => crossPromotionPlansApi.remove(id),
    onSuccess: ({ id }) => {
      qc.setQueryData<CrossPromotionPlan[]>(
        crossPromotionPlanKeys.combined,
        (current) => current?.filter((plan) => plan.id !== id) ?? [],
      );
      void Promise.all([
        qc.invalidateQueries({ queryKey: telegramChannelKeys.lists() }),
        qc.invalidateQueries({ queryKey: telegramChannelKeys.cardLists() }),
        refreshCalendar(),
        qc.invalidateQueries({
          queryKey: telegramChannelKeys.trafficAttributions(),
        }),
      ]);
    },
  });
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
        title={header.title}
        subtitle={header.subtitle}
        action={
          <AdsHeaderActions>
            <Button
              onClick={() => startCreation()}
            >
              <Plus size={16} /> {header.actionLabel}
            </Button>
          </AdsHeaderActions>
        }
      />
      {sectionTabs}
      <CrossPromotionPlanStatusTabs
        plans={plans}
        folderCounts={folderPages[0]?.statusCounts}
        value={planTab}
        onChange={setPlanTab}
        ariaLabel="Promotion status"
      />
      <div className="mt-4">
        {refreshFolderLinks.isError ? <ErrorState text="Could not refresh the folder invite links." /> : null}
        {plansQuery.isError ? <ErrorState text="Could not load promotion placements." /> : null}
        {planTab !== "DRAFT" && foldersQuery.isError ? (
          <ErrorState text="Could not load promotion folders." />
        ) : null}
        {loading ? <LoadingState /> : null}
        {!entries.length ? (
          !loading && !plansQuery.isError && (planTab === "DRAFT" || !foldersQuery.isError) ? (
            <EmptyState
              text={planTab === "ACTIVE"
                ? i18n?.t("ads.no_active_promotions") ?? "No active promotions."
                : `No ${planTab.toLowerCase()} promotions.`}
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
                      onDelete={() => setFolderFlow({ kind: "delete", folderId: folder.id, title: folder.title })}
                      onRefreshInviteLinks={() => refreshFolderLinks.mutate(folder.id)}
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
                    plan={plan}
                    onEdit={(source) => {
                      setEditingPlan(source);
                      setModalKind(source.kind);
                      setOpen(true);
                    }}
                    onDelete={() => setDeletePlan(plan)}
                    onResume={(source) => !resumeMutation.isPending && resumeMutation.mutate(source)}
                    onSendToBot={(source) => sendToBotMutation.mutate(source.id)}
                    sendingToBot={sendToBotMutation.isPending}
                    onOpenPromo={setPreviewPromoId}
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
            {i18n?.t("ads.load_more_folders") ?? "Load more folders"}
          </Button>
        ) : null}
      </div>
      <Modal
        open={choosingKind}
        title={i18n?.t("ads.promotion_type") ?? "Promotion type"}
        onClose={() => setChoosingKind(false)}
      >
        <div className="space-y-4">
          <CrossPromotionKindChoice kind={selectedCreationKind} onSelect={setSelectedCreationKind} />
          <CrossPromotionDraftChooser kind={selectedCreationKind} onOpen={openCreation} />
        </div>
      </Modal>
      {folderFlow ? (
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
        loading={channelsQuery.isLoading || networksQuery.isLoading}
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
          replacePublicationMutation.mutateAsync({ publicationId, payload })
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
            await crossPromotionPlansApi.updateDetails(editingPlan.id, {
              title: payload.title,
              ...(payload.publicationPost.iconId !== editingPlan.publicationPost.iconId ? { iconId: payload.publicationPost.iconId } : {}),
              advertiserId: payload.advertiserId,
              partnerTelegramUsername: payload.partnerTelegramUsername,
              ...(payload.kind === "DIRECT_MUTUAL" && JSON.stringify(editingPlan.targets) !== JSON.stringify(payload.targets)
                ? { targets: payload.targets } : {}),
            });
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
        title="Edit Promo"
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
        entityName={deletePlan?.title ?? "mutual promotion"}
        description="Linked scheduled or published Telegram posts will be removed before this promotion is deleted."
        onConfirm={async () => {
          if (!deletePlan) return;
          await deleteAction.run(() => deleteMutation.mutateAsync(deletePlan.id), { rethrow: true });
        }}
      />
    </>
  );
}
