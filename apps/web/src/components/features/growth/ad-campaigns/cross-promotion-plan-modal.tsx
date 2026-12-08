"use client";

import { ownPromotionPost, ownPromotionTargets } from "./own-promotion-publications";
import { crossPromotionPlacementProduct } from "./cross-promotion-plan-summary";
import { isAxiosError } from "axios";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type {
  CreateCrossPromotionPlanPayload,
  UpdateCrossPromotionPlanDetails,
  CrossPromotionPlan,
  CrossPromotionPlanKind,
  TelegramChannelNetworkOption,
  TelegramAdProduct,
  TelegramSystemBotPostDraft,
} from "@telegram-system/shared";
import {
  telegramAdSalesApi,
  telegramSystemBotApi,
  type Promo,
  type TelegramChannel,
  type TelegramInviteLinkOption,
} from "@/lib/api";
import { zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { crossPromotionDirectOperationsApi } from "@/lib/features/growth/cross-promotion-direct-operations-api";
import { renderSelectedPromoDraft } from "./promo-invite-template";
import { useTelegramSystemBotPostFlow } from "@/hooks/use-telegram-system-bot-post-flow";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import type { CrossPromotionPlacementSettingsValue } from "./cross-promotion-placement-settings";
import { ensureCrossPromotionPartnerClient } from "./cross-promotion-partner-client";
import type { CrossPromotionModalMode } from "./cross-promotion-modal-title";
import { useCrossPromotionDraftState } from "./use-cross-promotion-draft-state";
import { CrossPromotionPlanView } from "./cross-promotion-plan-view";
import { promotionScheduleChanged } from "./cross-promotion-edit-changes";
import { CrossPromotionPublishConfirmation } from "./cross-promotion-publish-confirmation";
import { canSubmitCrossPromotion, hasCrossPromotionPostContent } from "./cross-promotion-submit-validation";
import type { DirectPromotionHistorySelection } from "./cross-promotion-direct-history";
import {
  isCurrentPromotionScope,
  useCrossPromotionDirectScope,
} from "./use-cross-promotion-direct-scope";
import { localPromotionScheduleInput, nativePromotionScheduleInput, mixedPromotionScheduleInput } from "./cross-promotion-local-reschedule-input";
import { useCrossPromotionLocalReschedule } from "./use-cross-promotion-local-reschedule";
import { CrossPromotionLocalRescheduleRecovery } from "./cross-promotion-local-reschedule-recovery";
import { useCrossPromotionNativeReschedule } from "./use-cross-promotion-native-reschedule";
import { CrossPromotionNativeRescheduleRecovery } from "./cross-promotion-native-reschedule-recovery";
import { useOptionalI18n } from "@/providers/i18n-provider";

const isOwn = (channel: TelegramChannel) => Boolean(channel.adminLinks?.length);
const searchAdvertisers = (query: string) =>
  telegramAdSalesApi.searchAdvertisers({ q: query, limit: 20 });

const postFingerprint = (post: TelegramSystemBotPostDraft | undefined) =>
  JSON.stringify({
    title: post?.title ?? "",
    text: post?.text ?? "",
    plainText: post?.plainText ?? "",
    formattedHtml: post?.formattedHtml ?? "",
    imageUrls: post?.imageUrls ?? [],
    mediaItems: post?.mediaItems ?? [],
    buttonRows: post?.buttonRows ?? [],
  });

const hasInlineButtons = (post: TelegramSystemBotPostDraft | undefined) =>
  Boolean(post?.buttonRows?.some((row) => row.length));

export function CrossPromotionPlanModal({
  open,
  kind,
  onBack,
  initialDraftId,
  initial,
  mode = "create",
  channels,
  networks,
  loading,
  saving,
  onClose,
  onSubmit,
  onDirectAccepted,
  onReplaceAndPublishNow,
  onUpdatePublicationInTelegram,
  onReplacePublicationAndPublishNow,
  onUpdatePublicationChannelSchedule,
  onReplacePublicationChannelSchedule,
  onSaveDraft,
  onUpdateDetails,
  onApplyPublicationEdits,
}: {
  open: boolean;
  kind: CrossPromotionPlanKind;
  onBack?: () => void;
  initialDraftId?: string | null;
  initial: CrossPromotionPlan | null;
  mode?: CrossPromotionModalMode;
  channels: TelegramChannel[];
  networks: TelegramChannelNetworkOption[];
  loading: boolean;
  saving: boolean;
  onClose: () => void;
  onSubmit: (payload: CreateCrossPromotionPlanPayload) => Promise<unknown>;
  onDirectAccepted?: (selection: DirectPromotionHistorySelection) => void;
  onReplaceAndPublishNow?: (
    payload: CreateCrossPromotionPlanPayload,
  ) => Promise<unknown>;
  onUpdatePublicationInTelegram?: (
    publicationId: string,
    payload: CreateCrossPromotionPlanPayload,
  ) => Promise<unknown>;
  onReplacePublicationAndPublishNow?: (
    publicationId: string,
    payload: CreateCrossPromotionPlanPayload,
  ) => Promise<unknown>;
  onUpdatePublicationChannelSchedule?: (
    publicationId: string,
    channelId: string,
    payload: CreateCrossPromotionPlanPayload,
  ) => Promise<unknown>;
  onReplacePublicationChannelSchedule?: (
    publicationId: string,
    channelId: string,
    payload: CreateCrossPromotionPlanPayload,
  ) => Promise<unknown>;
  onSaveDraft: (
    draft: Record<string, unknown>,
    id?: string,
  ) => Promise<unknown>;
  onApplyPublicationEdits?: (ids: string[], payload: CreateCrossPromotionPlanPayload) => Promise<unknown>;
  onUpdateDetails?: (details: UpdateCrossPromotionPlanDetails) => Promise<unknown>;
}) {
  const state = useCrossPromotionDraftState({
    open,
    initial,
    kind,
    initialDraftId,
  });
  const {
    iconId,
    title,
    publisherIds,
    partnerIds,
    partnerAdvertiserId,
    setPartnerAdvertiserId,
    partnerContact,
    partnerTelegram,
    targets,
    setTargets,
    post,
    setPost,
    additionalPublisherPosts,
    date,
    partnerDate,
    time,
    publisherSettings,
    partnerSettings,
    outboundMode,
    outboundPost,
    setOutboundPost,
    importedChannels,
    setError,
    timezone,
    draftValue,
    drafts,
  } = state;
  const i18n = useOptionalI18n();
  const directScope = useCrossPromotionDirectScope();
  const localReschedule = useCrossPromotionLocalReschedule(directScope, initial?.id, open);
  const nativeReschedule = useCrossPromotionNativeReschedule(directScope, initial?.id, open);
  const newDirect =
    !initial &&
    mode === "create" &&
    kind === "DIRECT_MUTUAL" &&
    Boolean(onDirectAccepted);
  const draftCommand = drafts.currentDraft?.id;
  const directIntent =
    open && newDirect && directScope && draftCommand
      ? JSON.stringify([directScope.workspaceId, directScope.actorId, draftCommand])
      : null;
  const directIntentRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    directIntentRef.current = directIntent;
    return () => {
      directIntentRef.current = null;
    };
  }, [directIntent]);
  const [botFlowTarget, setBotFlowTarget] = useState("post");
  const [showValidationErrors, setShowValidationErrors] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [submittingSchedule, setSubmittingSchedule] = useState(false);
  // React state is applied after this click handler returns. Keep an immediate
  // guard as well, so rapid repeated clicks cannot start duplicate schedules
  // while an async partner lookup is still running.
  const submittingScheduleRef = useRef(false);
  const [confirmPublishNow, setConfirmPublishNow] = useState<string | null>(
    null,
  );
  const resolvedTargets = useRef(
    new Map<string, { promo?: Promo; inviteLink?: TelegramInviteLinkOption }>(),
  );
  useEffect(() => {
    if (!open) return;
    resolvedTargets.current.clear();
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setShowValidationErrors(false);
    });
    return () => {
      cancelled = true;
    };
  }, [initial, open, timezone]);

  const allChannels = useMemo(
    () => [
      ...channels,
      ...importedChannels.filter(
        (imported) => !channels.some((channel) => channel.id === imported.id),
      ),
    ],
    [channels, importedChannels],
  );
  const ownChannels = useMemo(() => allChannels.filter(isOwn), [allChannels]);
  const ownNetworks = useMemo(
    () =>
      networks.filter((network) =>
        network.channels.some((member) =>
          ownChannels.some((channel) => channel.id === member.id),
        ),
      ),
    [networks, ownChannels],
  );
  const placementChannelIds = useMemo(
    () => [...new Set([...publisherIds, ...partnerIds])].sort(),
    [partnerIds, publisherIds],
  );
  const productsQuery = useQuery({
    queryKey: telegramAdSalesKeys.productsByChannels(placementChannelIds),
    queryFn: () =>
      telegramAdSalesApi.listProductsByChannels(placementChannelIds),
    enabled: open && placementChannelIds.length > 0,
    staleTime: 60_000,
  });
  const productsByChannelId: Record<string, TelegramAdProduct[]> =
    productsQuery.data ?? {};
  const botQuery = useQuery({
    queryKey: ["telegram-system-bot", "connection"],
    queryFn: telegramSystemBotApi.connection,
    enabled: open,
    staleTime: 30_000,
  });
  const botTargetStorageKey = botQuery.data?.currentWorkspaceId
    ? `cross-promotion-post-import-target:${botQuery.data.currentWorkspaceId}`
    : undefined;
  useEffect(() => {
    if (!open || !botTargetStorageKey) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const storedTarget = window.localStorage.getItem(botTargetStorageKey);
      if (
        storedTarget === "post" ||
        storedTarget === "outbound" ||
        storedTarget?.startsWith("publisher:")
      )
        setBotFlowTarget(storedTarget);
    });
    return () => {
      cancelled = true;
    };
  }, [botTargetStorageKey, open]);
  const targetIds = targets.map((target) => target.telegramChannelId);
  const resolvedTarget = (target: (typeof targets)[number], index: number) =>
    resolvedTargets.current.get(`target:${index}`) ??
    resolvedTargets.current.get(target.telegramChannelId);
  const updateTargetIds = (ids: string[]) =>
    setTargets(
      ids.map(
        (channelId) =>
          targets.find((target) => target.telegramChannelId === channelId) ?? {
            telegramChannelId: channelId,
            promoId: "",
            inviteLinkId: "",
          },
      ),
    );
  const botFlow = useTelegramSystemBotPostFlow({
    mode: "single",
    recoveryKey: "cross-promotion",
    importContext: "Cross-promotion plan",
    workspaceId: botQuery.data?.currentWorkspaceId,
    botUsername: botQuery.data?.botUsername,
    enabled: open,
    onImported: (draft) => {
      const storedTarget = botTargetStorageKey
        ? window.localStorage.getItem(botTargetStorageKey)
        : null;
      const target = storedTarget ?? botFlowTarget;
      if (target === "outbound") setOutboundPost(draft);
      else if (target.startsWith("publisher:")) {
        const publicationId = target.slice("publisher:".length);
        state.setAdditionalPublisherPosts((current) =>
          current.map((publication) =>
            publication.id === publicationId
              ? { ...publication, post: draft }
              : publication,
          ),
        );
      } else setPost(draft);
      if (botTargetStorageKey)
        window.localStorage.removeItem(botTargetStorageKey);
    },
    errorCopy: {
      preview:
        "Select a promo and invite link, then try sending it to the bot again.",
      read: "Could not load the forwarded post from the bot.",
    },
  });
  const resetBotFlow = botFlow.reset;
  useEffect(() => {
    if (!open) void resetBotFlow();
  }, [open, resetBotFlow]);
  useEffect(() => {
    if (botFlow.terminalStatus && botTargetStorageKey)
      window.localStorage.removeItem(botTargetStorageKey);
  }, [botFlow.terminalStatus, botTargetStorageKey]);
  const publishedPosts = initial?.publicationPost.publisherPublications?.map(
    (publication) => publication.post,
  ) ?? [initial?.publicationPost];
  const editedPublisherPosts = [
    post,
    ...additionalPublisherPosts.map((item) => item.post),
  ];
  const publicationChanges = Object.fromEntries(
    editedPublisherPosts.map((editedPost, index) => [
      initial?.publicationPost.publisherPublications?.[index]?.id ??
        (index === 0 ? "publisher-1" : additionalPublisherPosts[index - 1]?.id),
      postFingerprint(publishedPosts[index]) !== postFingerprint(editedPost),
    ]),
  ) as Record<string, boolean>;
  const publicationHasTelegramMessage = Object.fromEntries((initial?.placementPostIds ?? [])
    .filter(({ isPublishedInTelegram, publicationId }) => isPublishedInTelegram && publicationId)
    .map(({ publicationId }) => [publicationId, true])) as Record<string, boolean>;
  const requiresRepublish = Boolean(
    initial?.status === "ACTIVE" &&
    editedPublisherPosts.some(
      (editedPost, index) =>
        !hasInlineButtons(publishedPosts[index]) &&
        hasInlineButtons(editedPost),
    ),
  );
  const hasOutboundPost = hasCrossPromotionPostContent(outboundPost);
  const promoReady =
    targets.length > 0 &&
    targets.every(
      (target) =>
        target.inviteLinkId &&
        (outboundMode === "CUSTOM" ? hasOutboundPost : target.promoId),
    );
  const placement = (
    channelId: string,
    settings: CrossPromotionPlacementSettingsValue,
    defaultPlacementDate: string,
  ) => {
    const formatId = settings.formatIds[channelId] ?? "";
    const product = crossPromotionPlacementProduct(productsByChannelId, channelId, formatId);
    const scheduledAt = zonedDateTimeToUtc(
      settings.dates?.[channelId] || defaultPlacementDate,
      settings.times[channelId] || time,
      timezone,
    );
    const deleteAfterHours =
      product?.deleteAfterHours ?? product?.feedDurationHours;
    return {
      telegramChannelId: channelId,
      telegramAdProductId: formatId || null,
      scheduledAt: Number.isFinite(scheduledAt.getTime()) ? scheduledAt.toISOString() : "",
      deleteAt:
        deleteAfterHours && deleteAfterHours > 0 && Number.isFinite(scheduledAt.getTime())
          ? new Date(
              scheduledAt.getTime() + deleteAfterHours * 3_600_000,
            ).toISOString()
          : null,
      expectedViews: product?.estimatedViews ?? null,
    };
  };
  const submit = async (
    replaceAndPublishNow = false,
    publicationId?: string,
    channelId?: string,
  ) => {
    const uniqueLinks = kind === "OWN_CHANNELS" && targets.some((target) =>
      publisherIds.some((id) => Boolean(target.publisherInviteLinks?.[id])));
    const ownPosts = kind === "OWN_CHANNELS"
      ? publisherIds.map((id) => ownPromotionPost(outboundMode, post, targets, resolvedTarget, id))
      : [];
    const publicationPost = kind === "OWN_CHANNELS" ? ownPosts[0] : post;
    const publisherPlacements = publisherIds.map((id) => placement(id, publisherSettings, date));
    const additionalPlacements = additionalPublisherPosts.map((item) => ({
      id: item.id, post: item.post, placements: publisherIds.map((id) => placement(id, item.settings, date)),
    }));
    const desiredPlacements = [
      ...(uniqueLinks ? publisherPlacements.map((slot) => ({ id: `publisher-${slot.telegramChannelId}`, placements: [slot] }))
        : [{ id: initial?.publicationPost.publisherPublications?.[0]?.id ?? "publisher-1", placements: publisherPlacements }]),
      ...additionalPlacements,
    ];
    const unifiedEdit = initial && initial.status !== "DRAFT" && !publicationId && !replaceAndPublishNow;
    const scheduleChanged = unifiedEdit && promotionScheduleChanged(initial, desiredPlacements);
    const changedIds = Object.keys(publicationChanges).filter((id) => publicationChanges[id]);
    const outgoingChanged = kind === "OWN_CHANNELS" && (
      JSON.stringify(ownPromotionTargets(targets, publisherIds)) !== JSON.stringify(initial?.targets ?? []) ||
      outboundMode !== (initial?.publicationPost.partnerPostSource ?? "PROMO")
    );
    if (unifiedEdit && !scheduleChanged && !changedIds.length && !outgoingChanged) {
      await updateDetails();
      return;
    }
    if (unifiedEdit && !scheduleChanged && requiresRepublish && initial.status === "ACTIVE") {
      if (changedIds.length === 1) setConfirmPublishNow(changedIds[0]);
      else setError("Update posts requiring replacement one at a time.");
      return;
    }
    if (!canSubmitCrossPromotion({
      form: draftValue,
      kind,
      productsByChannelId,
      desiredPlacements,
      publicationPost,
      ownPosts,
    })) {
      setShowValidationErrors(true);
      setError("Fix the highlighted fields before saving.");
      return;
    }
    if (!publicationPost) return;
    if (
      newDirect &&
      (!directIntent || !directScope || !isCurrentPromotionScope(directScope))
    ) {
      setError(
        i18n?.t("ads.direct_schedule.scope_unavailable") ??
          "Wait for the workspace and draft to load before scheduling.",
      );
      return;
    }
    if (submittingScheduleRef.current) return;
    submittingScheduleRef.current = true;
    setSubmittingSchedule(true);
    try {
      setShowValidationErrors(false);
      setError("");
      const advertiserId =
        kind === "DIRECT_MUTUAL" && partnerContact.trim()
          ? await ensureCrossPromotionPartnerClient({
              advertiserId: partnerAdvertiserId,
              contact: partnerContact,
              telegramUsername: partnerTelegram,
            })
          : null;
      if (advertiserId) setPartnerAdvertiserId(advertiserId);
      const partnerPlacements = partnerIds.map((channelId) =>
        placement(channelId, partnerSettings, partnerDate),
      );
      const publisherPublications = [
        ...(uniqueLinks ? publisherPlacements.map((slot, index) => {
          const draft = ownPosts[index]!;
          return {
            id: `publisher-${slot.telegramChannelId}`,
            post: { ...draft, title: draft.title.trim() || title.trim() },
            placements: [slot],
          };
        }) : [{
          id: desiredPlacements[0].id,
          post: {
            ...publicationPost,
            title: publicationPost.title.trim() || title.trim(),
          },
          placements: publisherPlacements,
        }]),
        ...additionalPlacements.map((publication) => ({
          ...publication,
          post: { ...publication.post, title: publication.post.title.trim() || title.trim() },
        })),
      ];
      const scheduledAt = new Date(
        Math.min(
          ...publisherPublications.flatMap((publication) =>
            publication.placements.map((placement) =>
              Date.parse(placement.scheduledAt),
            ),
          ),
        ),
      ).toISOString();
      const trackingBoundaries = [
        ...publisherPublications.flatMap(
          (publication) => publication.placements,
        ),
        ...partnerPlacements,
      ].flatMap((item) => {
        return item.deleteAt ? [new Date(item.deleteAt)] : [];
      });
      const configuredTargets = kind === "OWN_CHANNELS"
        ? ownPromotionTargets(targets, publisherIds)
        : targets;
      const payload = {
        kind,
        advertiserId: kind === "DIRECT_MUTUAL" ? advertiserId : null,
        partnerTelegramUsername:
          kind === "DIRECT_MUTUAL" ? partnerTelegram.trim() || null : null,
        title: title.trim(),
        publisherChannelIds: publisherIds,
        partnerChannelIds: kind === "DIRECT_MUTUAL" ? partnerIds : [],
        targets: configuredTargets,
        publicationPost: {
          ...publicationPost,
          title: publicationPost.title.trim() || title.trim(),
          iconId,
          ...(kind === "OWN_CHANNELS" && outboundMode === "CUSTOM" ? { ownSourcePost: post } : {}),
          partnerPostSource: outboundMode,
          publisherPlacements,
          partnerPlacements,
          publisherPublications,
          partnerPublications: (kind === "DIRECT_MUTUAL" ? configuredTargets : []).map((target, index) => {
            const resolved = resolvedTarget(target, index);
            const generated =
              outboundMode === "PROMO" && resolved?.promo && resolved.inviteLink
                ? renderSelectedPromoDraft(
                    resolved.promo,
                    resolved.inviteLink.url,
                  )
                : outboundPost;
            return {
              id: `partner-${index + 1}`,
              target,
              post: generated,
              placements: partnerPlacements,
            };
          }),
          partnerPublicationPost: (() => {
            if (outboundMode === "CUSTOM") return outboundPost;
            const first = configuredTargets[0];
            const resolved = first ? resolvedTarget(first, 0) : undefined;
            return resolved?.promo && resolved.inviteLink
              ? renderSelectedPromoDraft(
                  resolved.promo,
                  resolved.inviteLink.url,
                )
              : null;
          })(),
        },
        scheduledAt,
        trackingEndsAt: trackingBoundaries.length
          ? new Date(
              Math.max(...trackingBoundaries.map((item) => item.getTime())),
            ).toISOString()
          : null,
      } satisfies CreateCrossPromotionPlanPayload;
      const scopeOnly = publicationId && channelId ? { publicationId, channelId } : undefined;
      const pureSchedule = initial && directScope && !outgoingChanged && !changedIds.length && (scopeOnly || (!replaceAndPublishNow && scheduleChanged && payload.title === initial.title && (payload.advertiserId ?? null) === (initial.advertiserId ?? null) && (payload.partnerTelegramUsername ?? null) === (initial.partnerTelegramUsername ?? null) && JSON.stringify(payload.targets) === JSON.stringify(initial.targets)));
      if (pureSchedule) {
        const pureLocal=localPromotionScheduleInput(initial,payload,scopeOnly);
        if (pureLocal) { await localReschedule.submit(pureLocal); return; }
        const pureNative=nativePromotionScheduleInput(initial,payload,scopeOnly) ?? mixedPromotionScheduleInput(initial,payload,scopeOnly);
        if (pureNative) { await nativeReschedule.submit(pureNative); return; }
      }
      if (publicationId && channelId && replaceAndPublishNow && onReplacePublicationChannelSchedule) {
        await onReplacePublicationChannelSchedule(publicationId, channelId, payload);
      } else if (publicationId && channelId && onUpdatePublicationChannelSchedule) {
        await onUpdatePublicationChannelSchedule(publicationId, channelId, payload);
      } else if (
        publicationId &&
        replaceAndPublishNow &&
        onReplacePublicationAndPublishNow
      ) {
        await onReplacePublicationAndPublishNow(publicationId, payload);
        if (confirmPublishNow === publicationId && onUpdateDetails) await onUpdateDetails({
          title: payload.title, advertiserId: payload.advertiserId, partnerTelegramUsername: payload.partnerTelegramUsername,
          ...(payload.kind === "DIRECT_MUTUAL" && JSON.stringify(initial?.targets) !== JSON.stringify(payload.targets) ? { targets: payload.targets } : {}),
        });
      } else if (publicationId && onUpdatePublicationInTelegram) {
        await onUpdatePublicationInTelegram(publicationId, payload);
      } else if (replaceAndPublishNow && onReplaceAndPublishNow) {
        await onReplaceAndPublishNow(payload);
      } else if (unifiedEdit && !scheduleChanged && !outgoingChanged && initial.status !== "COMPLETED" && onApplyPublicationEdits && initial.publicationPost.publisherPublications?.length) {
        await onApplyPublicationEdits(changedIds, payload);
      } else if (newDirect && directScope && draftCommand && onDirectAccepted) {
        if (directIntentRef.current !== directIntent) return;
        const receipt = await crossPromotionDirectOperationsApi.start(directScope, {
          clientCommandId: draftCommand,
          plan: payload,
        });
        if (
          directIntentRef.current !== directIntent ||
          !isCurrentPromotionScope(directScope)
        )
          return;
        drafts.clearCurrentDraft();
        onDirectAccepted({ scope: directScope, operationId: receipt.id });
        return;
      } else {
        await onSubmit(payload);
      }
      drafts.clearCurrentDraft();
    } catch (cause) {
      if (newDirect) {
        if (directIntentRef.current !== directIntent) return;
        const conflict = isAxiosError(cause) && cause.response?.status === 409;
        setError(
          conflict
            ? i18n?.t("ads.direct_schedule.command_conflict") ??
                "This draft already has a scheduling request. Open scheduling history to review it."
            : i18n?.t("ads.direct_schedule.admission_error") ??
                "Could not confirm the scheduling request. Retry from this draft or check scheduling history.",
        );
      } else {
        setError(
          cause instanceof Error
            ? cause.message
            : "Could not create and schedule this placement.",
        );
      }
    } finally {
      submittingScheduleRef.current = false;
      setSubmittingSchedule(false);
    }
  };
  const updateDetails = async () => {
    if (!onUpdateDetails || submittingScheduleRef.current) return;
    submittingScheduleRef.current = true;
    setSubmittingSchedule(true);
    try {
      setError("");
      const trackingChanged = kind === "DIRECT_MUTUAL" &&
        JSON.stringify(targets) !== JSON.stringify(initial?.targets ?? []);
      if (trackingChanged && !promoReady && targets.length) {
        setError("Choose the promoted channel, promo and tracking invite link.");
        return;
      }
      const advertiserId =
        kind === "DIRECT_MUTUAL" && partnerContact.trim()
          ? await ensureCrossPromotionPartnerClient({
              advertiserId: partnerAdvertiserId,
              contact: partnerContact,
              telegramUsername: partnerTelegram,
            })
          : null;
      if (advertiserId) setPartnerAdvertiserId(advertiserId);
      await onUpdateDetails({
        title: title.trim(),
        ...(trackingChanged ? { targets } : {}),
        ...(iconId !== (initial?.publicationPost.iconId ?? null) ? { iconId } : {}),
        advertiserId,
        partnerTelegramUsername:
          kind === "DIRECT_MUTUAL" ? partnerTelegram.trim() || null : null,
      });
      drafts.clearCurrentDraft();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not update details.",
      );
    } finally {
      submittingScheduleRef.current = false;
      setSubmittingSchedule(false);
    }
  };
  const saveDraft = async () => {
    setSavingDraft(true);
    setError("");
    try {
      // A saved plan can only be overwritten when it is already a database
      // draft. Saving an active/scheduled plan creates a separate editable
      // draft instead of attempting an invalid draft update.
      await onSaveDraft(
        draftValue as unknown as Record<string, unknown>,
        initial?.status === "DRAFT" ? initial.id : undefined,
      );
      drafts.clearCurrentDraft();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this draft.");
    } finally {
      setSavingDraft(false);
    }
  };
  if (nativeReschedule.show && (nativeReschedule.pendingInput || nativeReschedule.anyActive || nativeReschedule.operation?.status === "UNKNOWN" || !localReschedule.show)) return <CrossPromotionNativeRescheduleRecovery job={nativeReschedule} timezone={timezone} onClose={onClose} />;
  if (localReschedule.show) return <CrossPromotionLocalRescheduleRecovery job={localReschedule} timezone={timezone} onClose={onClose} />;
  return (
    <>
      <CrossPromotionPlanView
        open={open}
        kind={kind}
        onBack={onBack}
        initial={initial}
        mode={mode}
        loading={
          loading ||
          (newDirect && !drafts.currentDraft && drafts.pendingDrafts.length === 0)
        }
        saving={saving || submittingSchedule}
        savingDraft={savingDraft}
        onClose={onClose}
        onSubmit={() => void submit()}
        onUpdatePublicationInTelegram={
          initial?.status !== "DRAFT" && onUpdatePublicationInTelegram
            ? (publicationId) => void submit(false, publicationId)
            : undefined
        }
        onReplacePublicationAndPublishNow={
          initial?.status !== "DRAFT" && onReplacePublicationAndPublishNow
            ? (publicationId) => setConfirmPublishNow(publicationId)
            : undefined
        }
        onUpdatePublicationChannelSchedule={
          initial?.status !== "DRAFT" && onUpdatePublicationChannelSchedule
            ? (publicationId, channelId) => void submit(false, publicationId, channelId)
            : undefined
        }
        onReplacePublicationChannelSchedule={
          initial?.status !== "DRAFT" && onReplacePublicationChannelSchedule
            ? (publicationId, channelId) => void submit(true, publicationId, channelId)
            : undefined
        }
        onSaveDraft={() => void saveDraft()}
        state={state}
        allChannels={allChannels}
        ownChannels={ownChannels}
        ownNetworks={ownNetworks}
        productsByChannelId={productsByChannelId}
        targetIds={targetIds}
        updateTargetIds={updateTargetIds}
        botConnected={Boolean(botQuery.data?.connected)}
        botFlow={botFlow}
        botFlowTarget={botFlowTarget}
        setBotFlowTarget={setBotFlowTarget}
        botTargetStorageKey={botTargetStorageKey}
        resolvedTargets={resolvedTargets}
        promoReady={promoReady}
        showValidationErrors={showValidationErrors}
        publicationChanges={publicationChanges}
        publicationHasTelegramMessage={publicationHasTelegramMessage}
        searchAdvertisers={searchAdvertisers}
        resolveOutboundPreview={(targetIndex = 0) => {
          if (outboundMode === "CUSTOM") return outboundPost;
          const target = targets[targetIndex];
          const resolved = target
            ? resolvedTarget(target, targetIndex)
            : undefined;
          return resolved?.promo && resolved.inviteLink
            ? renderSelectedPromoDraft(resolved.promo, resolved.inviteLink.url)
            : undefined;
        }}
        onSendPublisherPost={(id, publisherPost) => {
          const target = `publisher:${id}`;
          setBotFlowTarget(target);
          if (botTargetStorageKey)
            window.localStorage.setItem(botTargetStorageKey, target);
          void botFlow.send(publisherPost);
        }}
      />
      <CrossPromotionPublishConfirmation
        open={Boolean(confirmPublishNow)}
        isDraft={initial?.status === "DRAFT"}
        saving={saving}
        onClose={() => setConfirmPublishNow(null)}
        onConfirm={() => {
          setConfirmPublishNow(null);
          void submit(
            true,
            confirmPublishNow === "all" ? undefined : (confirmPublishNow ?? undefined),
          );
        }}
      />
    </>
  );
}
