"use client";

import { ownPromotionPost, ownPromotionTargets } from "./own-promotion-publications";
import { crossPromotionPlacementProduct } from "./cross-promotion-plan-summary";
import { isAxiosError } from "axios";
import { safeApiErrorMessage } from "@/i18n/error-localization";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useEffect, useMemo, useRef, useState } from "react";
import { useOptionalBackgroundModal } from "@/providers/background-modal-provider";
import { useQuery } from "@tanstack/react-query";
import type {
  CreateCrossPromotionPlanPayload,
  UpdateCrossPromotionPlanDetails,
  CrossPromotionPlan,
  CrossPromotionSaveReport,
  CrossPromotionPlanKind,
  TelegramChannelNetworkOption,
  TelegramAdProduct,
} from "@telegram-system/shared";
import {
  apiErrorMessage,
  telegramAdSalesApi,
  telegramSystemBotApi,
  type TelegramChannel,
} from "@/lib/api";
import { zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { renderSelectedPromoDraft } from "./promo-invite-template";
import type { CreateSlot } from "@/hooks/use-create-request";
import { useTelegramSystemBotPostFlow } from "@/hooks/use-telegram-system-bot-post-flow";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import type { CrossPromotionPlacementSettingsValue } from "./cross-promotion-placement-settings";
import { ensureCrossPromotionPartnerClient } from "./cross-promotion-partner-client";
import type { CrossPromotionModalMode } from "./cross-promotion-modal-title";
import { placementAutoTitle, placementLinkName } from "./placement-link-name";
import { useCrossPromotionDraftState } from "./use-cross-promotion-draft-state";
import { CrossPromotionPlanView } from "./cross-promotion-plan-view";
import { FORMATS_LOADING_FALLBACK, savePartialProblem, summarizeSaveReport } from "./cross-promotion-save-report";
import { hasInlineButtons, postFingerprint, promotionScheduleChanged } from "./cross-promotion-edit-changes";
import { CrossPromotionPublishConfirmation } from "./cross-promotion-publish-confirmation";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import type { StepProblem } from "@/components/ui/v2/step-window";
import { canSaveCrossPromotionDraft, isLegacyCrossPromotionDraft } from "./cross-promotion-plan-actions";
import { importCrossPromotionPost } from "./cross-promotion-bot-flow-status";
import type { PromotionKind } from "./cross-promotion-create-steps";
import { promotionForm } from "./mutual-promotion/v2/promotion-form";
import { PromotionWizard } from "./mutual-promotion/v2/promotion-wizard";
import { editSourceMessage, editSourceProblem, type EditSource } from "./mutual-promotion/v2/edit-source-validation";
import { formatInvalidCrossPromotionFields, hasCrossPromotionPostContent, invalidCrossPromotionFields } from "./cross-promotion-submit-validation";
import { useUiText } from "@/i18n/ui-text";

const isOwn = (channel: TelegramChannel) => Boolean(channel.adminLinks?.length);
const searchAdvertisers = (query: string) =>
  telegramAdSalesApi.searchAdvertisers({ q: query, limit: 20 });

export function CrossPromotionPlanModal({
  open,
  kind,
  onBack,
  onKind,
  initialDraftId,
  slot,
  initial,
  mode = "create",
  channels,
  networks, networkOptionsState,
  loading,
  saving,
  onClose,
  onSubmit,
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
  /** The v2 window switches the type with its tabs instead of a separate question. */
  onKind?: (kind: PromotionKind) => void;
  initialDraftId?: string | null;
  slot?: CreateSlot | null;
  initial: CrossPromotionPlan | null;
  mode?: CrossPromotionModalMode;
  channels: TelegramChannel[];
  networks: TelegramChannelNetworkOption[];
  networkOptionsState?: "refreshing" | "unavailable";
  loading: boolean;
  saving: boolean;
  onClose: () => void;
  onSubmit: (payload: CreateCrossPromotionPlanPayload, workspaceId?: string) => Promise<unknown>;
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
  const tx = useUiText();
  const backgroundSession = useOptionalBackgroundModal();
  const background = initial && initial.status !== "DRAFT" ? null : backgroundSession;
  const v2 = useIsV2();
  const state = useCrossPromotionDraftState({
    publisherDefaults: v2 ? { loading, networks, channels, networkOptionsState } : undefined,
    open,
    initial,
    kind,
    initialDraftId,
    slot,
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
  const canSaveDraft = canSaveCrossPromotionDraft(initial, mode);
  const legacyDraft = isLegacyCrossPromotionDraft(initial, canSaveDraft);
  const wizard = v2 && !legacyDraft && (!initial || mode === "edit" || canSaveDraft);
  const wizardForm = promotionForm(state, kind);
  const [botFlowTarget, setBotFlowTarget] = useState("post");
  const [showValidationErrors, setShowValidationErrors] = useState(false);
  const [validationReveal, setValidationReveal] = useState<{ token: number; fields: string[] }>({ token: 0, fields: [] });
  const [savingDraft, setSavingDraft] = useState(false);
  const [submittingSchedule, setSubmittingSchedule] = useState(false);
  // React state is applied after this click handler returns. Keep an immediate
  // guard as well, so rapid repeated clicks cannot start duplicate schedules
  // while an async partner lookup is still running.
  const submittingScheduleRef = useRef(false);
  const i18n = useOptionalI18n();
  /** A refused request is explained in the interface language, never as the server's English text. */
  const failureText = (cause: Error) =>
    isAxiosError(cause)
      ? i18n
        ? safeApiErrorMessage(cause, i18n.locale, i18n.t, apiErrorMessage(cause))
        : apiErrorMessage(cause)
      : cause.message;
  const [confirmPublishNow, setConfirmPublishNow] = useState<string | null>(null);
  const [confirmationError, setConfirmationError] = useState("");
  const resolvedTargets = useRef(
    new Map<string, EditSource>(),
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
  const partnerChannelNames = allChannels
    .filter((channel) => partnerIds.includes(channel.id))
    .map((channel) => channel.title)
    .join(" + ");
  const autoPartner = kind === "DIRECT_MUTUAL"
    ? partnerTelegram.trim() || partnerContact.trim() || initial?.advertiser?.displayName?.trim() || partnerChannelNames
    : partnerChannelNames;
  const effectiveTitle = initial?.title?.trim() || title.trim() || placementAutoTitle({ date, partner: autoPartner });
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
      if (wizard) wizardForm.takeImported(target, draft);
      else if (target === "outbound") setOutboundPost(draft);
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
        tx("Select a promo and invite link, then try sending it to the bot again."),
      read: tx("Could not load the forwarded post from the bot."),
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
  ): Promise<StepProblem | false | undefined> => {
    const fail = (message: string) => { setError(message); return { message }; };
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
      return updateDetails();
    }
    const sourceProblem = v2 && initial && initial.status !== "DRAFT" && editSourceProblem(targets, resolvedTargets.current, outboundMode === "PROMO");
    if (sourceProblem) return fail(editSourceMessage(sourceProblem, i18n?.locale === "ru"));
    if (unifiedEdit && !scheduleChanged && requiresRepublish && initial.status === "ACTIVE") {
      if (changedIds.length === 1) { setConfirmPublishNow(changedIds[0]); return false; }
      return fail(tx("Update posts requiring replacement one at a time."));
    }
    const invalidFields = invalidCrossPromotionFields({
      form: draftValue,
      kind,
      productsByChannelId,
      desiredPlacements,
      publicationPost,
      ownPosts,
    });
    if (invalidFields.length) {
      setShowValidationErrors(true);
      setValidationReveal((current) => ({ token: current.token + 1, fields: invalidFields }));
      return fail(tx("Fix the highlighted fields before saving: {fields}.", { fields: formatInvalidCrossPromotionFields(invalidFields, tx) }));
    }
    if (placementChannelIds.length && (!productsQuery.isSuccess || productsQuery.isPlaceholderData)) return fail(i18n?.t("telegramPosts.errors.formatsLoading") ?? FORMATS_LOADING_FALLBACK);
    if (!publicationPost) return fail(tx("Could not load the post to save."));
    if (submittingScheduleRef.current) return false;
    if (background?.workspaceId && localStorage.getItem("selected-workspace-id") !== background.workspaceId) {
      return fail(tx("Switch back to the original workspace to submit this promotion."));
    }
    submittingScheduleRef.current = true;
    let problem: StepProblem | undefined;
    const workspaceId = background?.workspaceId || localStorage.getItem("selected-workspace-id") || undefined;
    setSubmittingSchedule(true);
    try {
      // Resolves true only when every channel was confirmed by Telegram.
      const execute = async (): Promise<boolean> => {
      setShowValidationErrors(false);
      setError("");
      const advertiserId =
        kind === "DIRECT_MUTUAL" && partnerContact.trim()
          ? await ensureCrossPromotionPartnerClient({
              advertiserId: partnerAdvertiserId,
              contact: partnerContact,
              telegramUsername: partnerTelegram,
              workspaceId,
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
            post: { ...draft, title: draft.title.trim() || effectiveTitle },
            placements: [slot],
          };
        }) : [{
          id: desiredPlacements[0].id,
          post: {
            ...publicationPost,
            title: publicationPost.title.trim() || effectiveTitle,
          },
          placements: publisherPlacements,
        }]),
        ...additionalPlacements.map((publication) => ({
          ...publication,
          post: { ...publication.post, title: publication.post.title.trim() || effectiveTitle },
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
        title: effectiveTitle,
        publisherChannelIds: publisherIds,
        targets: configuredTargets,
        publicationPost: {
          ...publicationPost,
          title: publicationPost.title.trim() || effectiveTitle,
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
      if (publicationId && channelId && onReplacePublicationChannelSchedule) {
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
      } else {
        const saved = await onSubmit(payload, workspaceId);
        // Part of the save did not reach Telegram: keep what was entered so the
        // same save can be repeated for the rest.
        const report = summarizeSaveReport((saved as { saveReport?: CrossPromotionSaveReport } | undefined)?.saveReport);
        if (report.partial) {
          problem = fail(savePartialProblem(report, i18n?.t));
          return false;
        }
      }
      drafts.clearCurrentDraft();
      return true;
      };
      // The window closes only after a full save; a partial one stays open with the entered data.
      if (background) await background.run({ title: effectiveTitle, type: "vp" }, async () => {
        const complete = await execute();
        if (complete) background.close();
        return complete;
      });
      else await execute();
    } catch (cause) {
      problem = fail(
        cause instanceof Error
          ? failureText(cause)
          : tx("Could not create and schedule this placement."),
      );
    } finally {
      submittingScheduleRef.current = false;
      setSubmittingSchedule(false);
    }
    return problem;
  };
  const updateDetails = async (): Promise<StepProblem | undefined> => {
    if (!onUpdateDetails || submittingScheduleRef.current) return { message: tx("Could not update details.") };
    submittingScheduleRef.current = true;
    setSubmittingSchedule(true);
    try {
      setError("");
      const trackingChanged = kind === "DIRECT_MUTUAL" &&
        JSON.stringify(targets) !== JSON.stringify(initial?.targets ?? []);
      if (trackingChanged && !promoReady && targets.length) {
        const message = tx("Choose the promoted channel, promo and tracking invite link.");
        setError(message);
        return { message };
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
        title: effectiveTitle,
        ...(trackingChanged ? { targets } : {}),
        ...(iconId !== (initial?.publicationPost.iconId ?? null) ? { iconId } : {}),
        advertiserId,
        partnerTelegramUsername:
          kind === "DIRECT_MUTUAL" ? partnerTelegram.trim() || null : null,
      });
      drafts.clearCurrentDraft();
    } catch (cause) {
      const message = cause instanceof Error ? failureText(cause) : tx("Could not update details.");
      setError(message);
      return { message };
    } finally {
      submittingScheduleRef.current = false;
      setSubmittingSchedule(false);
    }
  };
  const saveDraft = async (): Promise<StepProblem | undefined> => {
    setSavingDraft(true);
    setError("");
    try {
      // A saved plan can only be overwritten when it is already a database
      // draft. Saving an active/scheduled plan creates a separate editable
      // draft instead of attempting an invalid draft update.
      await onSaveDraft(
        { ...draftValue, title: effectiveTitle } as unknown as Record<string, unknown>,
        initial?.status === "DRAFT" ? initial.id : undefined,
      );
      drafts.clearCurrentDraft();
      onClose();
    } catch (cause) {
      const message = cause instanceof Error ? failureText(cause) : tx("Could not save this draft.");
      setError(message);
      return { message };
    } finally {
      setSavingDraft(false);
    }
  };
  if (wizard) {
    if (!open || background?.visible === false) return null;
    return (<>
      <PromotionWizard
        form={wizardForm}
        plan={initial}
        lockedDraft={Boolean(initial && initial.status === "DRAFT" && !canSaveCrossPromotionDraft(initial, mode))}
        notice={confirmationError}
        drafts={drafts}
        meaningful={state.meaningful}
        timezone={timezone}
        loading={loading || state.waitingForDefaultNetwork || (!initial && !drafts.currentDraft)}
        channels={ownChannels}
        networks={ownNetworks}
        products={productsByChannelId}
        productsReady={!placementChannelIds.length || (productsQuery.isSuccess && !productsQuery.isPlaceholderData)}
        bot={{
          connected: Boolean(botQuery.data?.connected),
          importStatus: (target) => target === botFlowTarget ? botFlow.importStatus : "idle",
          sendStatus: botFlow.sendStatus,
          error: botFlow.error ?? "",
          take: (target) => void importCrossPromotionPost({ flow: botFlow, target, previousTarget: botFlowTarget, setTarget: setBotFlowTarget, storageKey: botTargetStorageKey }),
          cancel: () => void botFlow.cancelImport(),
          send: (draft) => void botFlow.send(draft),
        }}
        onKind={initial ? undefined : onKind}
        onClose={background ? background.close : onClose}
        onSaveDraft={saveDraft}
        onSchedule={(sources) => {
          setConfirmationError("");
          resolvedTargets.current = new Map(Object.entries(sources).map(([id, source]) => [id, { ...source, inviteLink: source.link }]));
          return submit();
        }}
      />
      <CrossPromotionPublishConfirmation open={Boolean(confirmPublishNow)} isDraft={initial?.status === "DRAFT"} saving={saving}
        onClose={() => setConfirmPublishNow(null)} onConfirm={() => {
          const publicationId = confirmPublishNow === "all" ? undefined : (confirmPublishNow ?? undefined);
          setConfirmPublishNow(null);
          void submit(true,publicationId).then(result=>{
            if (result === false) return;
            if (result) setConfirmationError(result.message); else onClose();
          });
        }}/>
    </>);
  }
  return (
    <>
      <CrossPromotionPlanView
        open={open && (background?.visible ?? true)}
        kind={kind}
        onBack={onBack}
        initial={initial}
        mode={mode}
        loading={loading}
        saving={background ? submittingSchedule : saving || submittingSchedule}
        savingDraft={savingDraft}
        onClose={background ? background.close : onClose}
        allowCloseWhileLoading={Boolean(background && submittingSchedule)}
        readOnlyReason={background?.workspaceId && typeof window !== "undefined" && localStorage.getItem("selected-workspace-id") !== background.workspaceId ? tx("Switch back to the original workspace to edit this promotion.") : undefined}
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
        validationReveal={validationReveal}
        publicationChanges={publicationChanges}
        publicationHasTelegramMessage={publicationHasTelegramMessage}
        partnerLinkTitle={placementLinkName({ date: partnerDate, partner: autoPartner })}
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
