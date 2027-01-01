"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useOptionalBackgroundModal } from "@/providers/background-modal-provider";
import { useQuery } from "@tanstack/react-query";
import type {
  TelegramAdProduct,
} from "@telegram-system/shared";
import {
  telegramAdSalesApi,
  telegramSystemBotApi,
  type TelegramChannel,
} from "@/lib/api";
import { renderSelectedPromoDraft } from "./promo-invite-template";
import { useTelegramSystemBotPostFlow } from "@/hooks/use-telegram-system-bot-post-flow";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { placementAutoTitle, placementLinkName } from "./placement-link-name";
import { useCrossPromotionDraftState } from "./use-cross-promotion-draft-state";
import { CrossPromotionPlanView } from "./cross-promotion-plan-view";
import { hasInlineButtons, postFingerprint } from "./cross-promotion-edit-changes";
import { CrossPromotionPublishConfirmation } from "./cross-promotion-publish-confirmation";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { deferredOwnExits } from "./deferred-own-plan";
import { canSaveCrossPromotionDraft, isLegacyCrossPromotionDraft } from "./cross-promotion-plan-actions";
import { promotionForm } from "./mutual-promotion/v2/promotion-form";
import { PromotionWizard } from "./mutual-promotion/v2/promotion-wizard";
import type { EditSource } from "./mutual-promotion/v2/edit-source-validation";
import { hasCrossPromotionPostContent } from "./cross-promotion-submit-validation";
import { useCrossPromotionPlanSave } from "./use-cross-promotion-plan-save";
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
    title,
    publisherIds,
    partnerIds,
    partnerContact,
    partnerTelegram,
    targets,
    setTargets,
    post,
    setPost,
    additionalPublisherPosts,
    date,
    partnerDate,
    outboundMode,
    outboundPost,
    setOutboundPost,
    importedChannels,
    timezone,
    drafts,
  } = state;
  const canSaveDraft = canSaveCrossPromotionDraft(initial, mode);
  const deferredExits = deferredRows ? deferredOwnExits(initial) : [];
  const deferred = deferredExits.length > 0;
  const legacyDraft = !deferred && isLegacyCrossPromotionDraft(initial, canSaveDraft);
  const wizard = v2 && !legacyDraft && (!initial || mode === "edit" || canSaveDraft);
  const wizardForm = promotionForm(state, kind);
  const [botFlowTarget, setBotFlowTarget] = useState("post");
  const [confirmPublishNow, setConfirmPublishNow] = useState<string | null>(null);
  const [confirmationError, setConfirmationError] = useState("");
  const resolvedTargets = useRef(
    new Map<string, EditSource>(),
  );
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
  const { submit, saveDraft, savingDraft, submittingSchedule, showValidationErrors, setShowValidationErrors, validationReveal } = useCrossPromotionPlanSave({
    kind, initial, state, background, wizard, v2, canSaveDraft, deferredExits, effectiveTitle,
    handlers: {
      onClose, onSubmit, onReplaceAndPublishNow, onUpdatePublicationInTelegram, onReplacePublicationAndPublishNow,
      onUpdatePublicationChannelSchedule, onReplacePublicationChannelSchedule, onSaveDraft, onUpdateDetails, onApplyPublicationEdits,
    },
    placementChannelIds, productsByChannelId, productsReady: productsQuery.isSuccess && !productsQuery.isPlaceholderData,
    publicationChanges, requiresRepublish, hasOutboundPost, promoReady,
    resolvedTargets, resolvedTarget, askPublishNow: setConfirmPublishNow,
  });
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
  }, [initial, open, setShowValidationErrors, timezone]);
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
