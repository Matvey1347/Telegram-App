"use client";

import { ownPromotionPost, ownPromotionTargets } from "./own-promotion-publications";
import { crossPromotionPlacement } from "./cross-promotion-placement";
import { isAxiosError } from "axios";
import { safeApiErrorMessage } from "@/i18n/error-localization";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useEffect, useMemo, useRef, useState } from "react";
import { useOptionalBackgroundModal } from "@/providers/background-modal-provider";
import { useQuery } from "@tanstack/react-query";
import type {
  ScheduleCrossPromotionPlanPayload,
  CrossPromotionSaveReport,
  TelegramAdProduct,
} from "@telegram-system/shared";
import {
  apiErrorMessage,
  telegramAdSalesApi,
  telegramSystemBotApi,
  type TelegramChannel,
} from "@/lib/api";
import { renderSelectedPromoDraft } from "./promo-invite-template";
import { useTelegramSystemBotPostFlow } from "@/hooks/use-telegram-system-bot-post-flow";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import type { CrossPromotionPlacementSettingsValue } from "./cross-promotion-placement-settings";
import { ensureCrossPromotionPartnerClient } from "./cross-promotion-partner-client";
import { placementAutoTitle, placementLinkName } from "./placement-link-name";
import { useCrossPromotionDraftState } from "./use-cross-promotion-draft-state";
import { CrossPromotionPlanView } from "./cross-promotion-plan-view";
import { FORMATS_LOADING_FALLBACK, savePartialProblem, summarizeSaveReport } from "./cross-promotion-save-report";
import { hasInlineButtons, postFingerprint, promotionScheduleChanged, promotionTargetsChanged } from "./cross-promotion-edit-changes";
import { wirePromotionTargets } from "./cross-promotion-wire-targets";
import { CrossPromotionPublishConfirmation } from "./cross-promotion-publish-confirmation";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import type { StepProblem } from "@/components/ui/v2/step-window";
import { deferredExitsChanged, deferredOwnExits, promotionStarted } from "./deferred-own-plan";
import { canSaveCrossPromotionDraft, isLegacyCrossPromotionDraft } from "./cross-promotion-plan-actions";
import { importCrossPromotionPost } from "./cross-promotion-bot-flow-status";
import { draftToSave } from "./mutual-promotion/v2/post-answer";
import { splitPendingExits } from "./mutual-promotion/v2/pending-exits";
import { promotionForm } from "./mutual-promotion/v2/promotion-form";
import { PromotionWizard } from "./mutual-promotion/v2/promotion-wizard";
import { editSourceMessage, editSourceProblem, type EditSource } from "./mutual-promotion/v2/edit-source-validation";
import { formatInvalidCrossPromotionFields, hasCrossPromotionPostContent, invalidCrossPromotionFields, isExplicitPartnerLater } from "./cross-promotion-submit-validation";
import { useUiText } from "@/i18n/ui-text";
import type { CrossPromotionPlanModalProps } from "./cross-promotion-plan-modal-props";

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
}: CrossPromotionPlanModalProps) {
  const tx = useUiText();
  const backgroundSession = useOptionalBackgroundModal();
  const background = initial && initial.status !== "DRAFT" ? null : backgroundSession;
  const v2 = useIsV2();
  /** Only the new window edits own exits that are all added later as its own rows. */
  const deferredRows = v2 && !initial?.activeJob;
  const state = useCrossPromotionDraftState({
    publisherDefaults: v2 ? { loading, networks, channels, networkOptionsState } : undefined,
    open,
    initial,
    kind,
    initialDraftId,
    slot,
    deferredRows,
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
  const deferredExits = deferredRows ? deferredOwnExits(initial) : [];
  const deferred = deferredExits.length > 0;
  const legacyDraft = !deferred && isLegacyCrossPromotionDraft(initial, canSaveDraft);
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
    target.clientId ? resolvedTargets.current.get(target.clientId) :
      resolvedTargets.current.get(`target:${index}`) ?? resolvedTargets.current.get(target.telegramChannelId);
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
    // The new window waits for its posts itself.
    enabled: open && !wizard,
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
        (outboundMode === "CUSTOM" ? hasOutboundPost : target.promoId || (target.customPost && hasCrossPromotionPostContent(target.customPost))),
    );
  const placement = (channelId: string, settings: CrossPromotionPlacementSettingsValue, defaultDate: string) =>
    crossPromotionPlacement({ channelId, settings, date: defaultDate, time, timezone, products: productsByChannelId });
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
    const allowPending = wizard && kind === "DIRECT_MUTUAL" && (!initial || initial.status === "DRAFT" || deferred);
    const publisherPlacements = publisherIds.map((id) => placement(id, publisherSettings, date));
    const additionalPlacements = additionalPublisherPosts.map((item) => ({
      id: item.id, post: item.post, answer: item.answer, placements: publisherIds.map((id) => placement(id, item.settings, date)),
    }));
    const desiredPlacements = [
      ...(uniqueLinks ? publisherPlacements.map((slot) => ({ id: `publisher-${slot.telegramChannelId}`, placements: [slot] }))
        : [{ id: initial?.publicationPost.publisherPublications?.[0]?.id ?? (deferred && state.mainPublication?.id || "publisher-1"), placements: publisherPlacements }]),
      ...additionalPlacements,
    ];
    const unifiedEdit = initial && initial.status !== "DRAFT" && !publicationId && !replaceAndPublishNow;
    const exitsChanged = Boolean(unifiedEdit && deferred && deferredExitsChanged(initial, [
      { ...desiredPlacements[0], post, answer: state.mainPublication?.answer }, ...additionalPlacements]));
    // Once its time has come nothing is replaced as a whole: a post is added to its own debt on the card.
    if (exitsChanged && promotionStarted(initial!))
      return fail(tx("The promotion has started. Add the post or drop the publication on its card."));
    const scheduleChanged = unifiedEdit && (deferred ? exitsChanged : promotionScheduleChanged(initial, desiredPlacements));
    const changedIds = deferred ? [] : Object.keys(publicationChanges).filter((id) => publicationChanges[id]);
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
      allowPending,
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
      const candidates = [
        ...(uniqueLinks ? publisherPlacements.map((slot, index) => {
          const draft = ownPosts[index]!;
          return {
            id: `publisher-${slot.telegramChannelId}`,
            post: { ...draft, title: draft.title.trim() || effectiveTitle },
            placements: [slot],
          };
        }) : [{
          id: allowPending ? state.mainPublication?.id ?? desiredPlacements[0].id : desiredPlacements[0].id,
          answer: allowPending ? state.mainPublication?.answer : undefined,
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
      const { ready, pending } = allowPending ? splitPendingExits(candidates) : { ready: candidates, pending: [] };
      const publisherPublications = ready.map(({ id, post: itemPost, placements }, index) => ({ id: allowPending && index === 0 ? "publisher-1" : id, post: itemPost, placements }));
      const firstPublication = publisherPublications[0];
      if (!firstPublication && !pending.length) return false;
      const sentPost = allowPending ? firstPublication?.post ?? publicationPost : publicationPost;
      const sentPlacements = allowPending ? firstPublication?.placements ?? [] : publisherPlacements;
      const scheduledAt = new Date(
        Math.min(
          ...(publisherPublications.length ? publisherPublications : pending).flatMap((publication) =>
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
      const wireTargets = wirePromotionTargets(targets, initial?.targets ?? []);
      const partnerPending = allowPending && outboundMode === "PROMO"
        ? targets.filter(isExplicitPartnerLater).map((target) => ({
          clientId: `partner-${wireTargets[targets.indexOf(target)]?.clientId ?? target.telegramChannelId}`, side: "PARTNER" as const,
          targetChannelId: target.telegramChannelId, placements: [],
        })) : [];
      const targetEntries = kind === "OWN_CHANNELS"
        ? ownPromotionTargets(targets, publisherIds).map((target, index) => ({ target, index }))
        : targets.map((target, index) => ({ target, index }))
          .filter(({ target }) => !(allowPending && outboundMode === "PROMO" && isExplicitPartnerLater(target)))
          .map(({ target: { partnerPostLater: _later, ...target }, index }) => ({ target, index }));
      const configuredTargets = kind === "OWN_CHANNELS"
        ? wirePromotionTargets(targetEntries.map(({ target }) => target), initial?.targets ?? [])
        : targetEntries.map(({ index }) => wireTargets[index]);
      const payload = {
        kind,
        advertiserId: kind === "DIRECT_MUTUAL" ? advertiserId : null,
        partnerTelegramUsername:
          kind === "DIRECT_MUTUAL" ? partnerTelegram.trim() || null : null,
        title: effectiveTitle,
        publisherChannelIds: publisherIds,
        targets: configuredTargets,
        publicationPost: {
          ...sentPost,
          title: sentPost.title.trim() || effectiveTitle,
          iconId,
          ...(kind === "OWN_CHANNELS" && outboundMode === "CUSTOM" ? { ownSourcePost: post } : {}),
          partnerPostSource: outboundMode,
          publisherPlacements: sentPlacements,
          partnerPlacements,
          publisherPublications,
          partnerPublications: (kind === "DIRECT_MUTUAL" ? targetEntries : []).map(({ target, index: originalIndex }, index) => {
            const resolved = resolvedTarget(target, originalIndex);
            const previous = initial?.publicationPost.partnerPublications?.find((item) => target.clientId && item.target?.clientId === target.clientId)
              ?? (target.clientId?.startsWith("legacy-") ? initial?.publicationPost.partnerPublications?.[originalIndex] : undefined);
            const generated =
              target.customPost ?? (outboundMode === "PROMO" && resolved?.promo && resolved.inviteLink
                ? renderSelectedPromoDraft(
                    resolved.promo,
                    resolved.inviteLink.url,
                  )
                : outboundPost);
            return {
              id: previous?.id ?? (configuredTargets[index]?.clientId ? `partner-${configuredTargets[index].clientId}` : `partner-${index + 1}`),
              target: configuredTargets[index],
              post: generated,
              placements: partnerPlacements,
            };
          }),
          partnerPublicationPost: (() => {
            if (outboundMode === "CUSTOM") return outboundPost;
            const first = targetEntries[0];
            if (first?.target.customPost) return first.target.customPost;
            const resolved = first ? resolvedTarget(first.target, first.index) : undefined;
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
        ...(pending.length || partnerPending.length ? { pendingPlacements: [...pending, ...partnerPending] } : {}),
        // These debts are rows of this form, so what it holds now comes instead of them; the candidates are what a failed first try saved.
        ...(allowPending && initial && (deferred || canSaveDraft) ? { replacedPendingIds: [...new Set([...deferredExits, ...candidates].map(({ id }) => id))] } : {}),
      } satisfies ScheduleCrossPromotionPlanPayload;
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
        promotionTargetsChanged(initial, targets);
      const sourceChanged = kind === "DIRECT_MUTUAL" && outboundMode !== (initial?.publicationPost.partnerPostSource ?? "PROMO");
      const customPostChanged = kind === "DIRECT_MUTUAL" && outboundMode === "CUSTOM" &&
        postFingerprint(outboundPost) !== postFingerprint(initial?.publicationPost.partnerPublicationPost ?? undefined);
      if (customPostChanged && !hasOutboundPost) {
        const message = tx("Add a text or at least one picture.");
        setError(message);
        return { message };
      }
      if ((trackingChanged || sourceChanged) && !promoReady && targets.length) {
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
        ...(trackingChanged || sourceChanged ? { targets: wirePromotionTargets(targets, initial?.targets ?? []) } : {}),
        ...(sourceChanged ? { partnerPostSource: outboundMode } : {}),
        ...(customPostChanged ? { partnerPublicationPost: outboundPost } : {}),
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
        { ...draftToSave(draftValue), title: effectiveTitle } as unknown as Record<string, unknown>,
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
        lockedDraft={Boolean(initial && initial.status === "DRAFT" && !deferred && !canSaveDraft)}
        deferred={deferred}
        notice={confirmationError}
        drafts={drafts}
        meaningful={state.meaningful}
        timezone={timezone}
        loading={loading || state.waitingForDefaultNetwork || (!initial && !drafts.currentDraft)}
        channels={ownChannels}
        networks={ownNetworks}
        products={productsByChannelId}
        productsReady={!placementChannelIds.length || (productsQuery.isSuccess && !productsQuery.isPlaceholderData)}
        connection={botQuery.data}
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
          if (target?.customPost) return target.customPost;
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
