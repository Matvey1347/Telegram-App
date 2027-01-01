"use client";

import { useRef, useState } from "react";
import { isAxiosError } from "axios";
import type { CrossPromotionPlan, CrossPromotionPlanKind, CrossPromotionSaveReport, CrossPromotionTargetInput, TelegramAdProduct } from "@telegram-system/shared";
import type { StepProblem } from "@/components/ui/v2/step-window";
import { safeApiErrorMessage } from "@/i18n/error-localization";
import { useUiText } from "@/i18n/ui-text";
import { apiErrorMessage } from "@/lib/api";
import type { useOptionalBackgroundModal } from "@/providers/background-modal-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { postFingerprint, promotionScheduleChanged, promotionTargetsChanged } from "./cross-promotion-edit-changes";
import { ensureCrossPromotionPartnerClient } from "./cross-promotion-partner-client";
import { crossPromotionPlacement } from "./cross-promotion-placement";
import type { CrossPromotionPlacementSettingsValue } from "./cross-promotion-placement-settings";
import type { CrossPromotionPlanModalProps } from "./cross-promotion-plan-modal-props";
import { buildCrossPromotionPlanPayload } from "./cross-promotion-plan-payload";
import { FORMATS_LOADING_FALLBACK, savePartialProblem, summarizeSaveReport } from "./cross-promotion-save-report";
import { formatInvalidCrossPromotionFields, invalidCrossPromotionFields } from "./cross-promotion-submit-validation";
import { wirePromotionTargets } from "./cross-promotion-wire-targets";
import { deferredExitsChanged, type deferredOwnExits, promotionStarted } from "./deferred-own-plan";
import { editSourceMessage, editSourceProblem, type EditSource } from "./mutual-promotion/v2/edit-source-validation";
import { draftToSave } from "./mutual-promotion/v2/post-answer";
import { ownPromotionPost, ownPromotionTargets } from "./own-promotion-publications";
import type { useCrossPromotionDraftState } from "./use-cross-promotion-draft-state";

/** How the window saves: every handler is the page's own request. */
type SaveHandlers = Pick<CrossPromotionPlanModalProps,
  | "onClose" | "onSubmit" | "onReplaceAndPublishNow" | "onUpdatePublicationInTelegram" | "onReplacePublicationAndPublishNow"
  | "onUpdatePublicationChannelSchedule" | "onReplacePublicationChannelSchedule" | "onSaveDraft" | "onUpdateDetails" | "onApplyPublicationEdits">;

/**
 * Saving of the promotion window: schedule, edit, replace, details and draft.
 * It answers with the problem to show, `false` when nothing was sent or the save
 * was partial, and `undefined` after a full save. The view stays in the modal.
 */
export function useCrossPromotionPlanSave({
  kind, initial, state, handlers, background, wizard, v2, canSaveDraft, deferredExits, effectiveTitle,
  placementChannelIds, productsByChannelId, productsReady, publicationChanges, requiresRepublish,
  hasOutboundPost, promoReady, resolvedTargets, resolvedTarget, askPublishNow,
}: {
  kind: CrossPromotionPlanKind;
  initial: CrossPromotionPlan | null;
  state: ReturnType<typeof useCrossPromotionDraftState>;
  handlers: SaveHandlers;
  background: ReturnType<typeof useOptionalBackgroundModal>;
  wizard: boolean;
  v2: boolean;
  canSaveDraft: boolean;
  deferredExits: ReturnType<typeof deferredOwnExits>;
  effectiveTitle: string;
  placementChannelIds: string[];
  productsByChannelId: Record<string, TelegramAdProduct[]>;
  /** The formats of exactly these channels are loaded. */
  productsReady: boolean;
  publicationChanges: Record<string, boolean>;
  requiresRepublish: boolean;
  hasOutboundPost: boolean;
  promoReady: boolean;
  resolvedTargets: { readonly current: ReadonlyMap<string, EditSource> };
  resolvedTarget: (target: CrossPromotionTargetInput, index: number) => EditSource | undefined;
  /** The change needs a new Telegram post: the person confirms it first. */
  askPublishNow: (publicationId: string) => void;
}) {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  const {
    onClose, onSubmit, onReplaceAndPublishNow, onUpdatePublicationInTelegram, onReplacePublicationAndPublishNow,
    onUpdatePublicationChannelSchedule, onReplacePublicationChannelSchedule, onSaveDraft, onUpdateDetails, onApplyPublicationEdits,
  } = handlers;
  const {
    iconId, publisherIds, partnerIds, partnerAdvertiserId, setPartnerAdvertiserId, partnerContact, partnerTelegram,
    targets, post, additionalPublisherPosts, date, partnerDate, time, publisherSettings, partnerSettings,
    outboundMode, outboundPost, setError, timezone, draftValue, drafts,
  } = state;
  const deferred = deferredExits.length > 0;
  const [showValidationErrors, setShowValidationErrors] = useState(false);
  const [validationReveal, setValidationReveal] = useState<{ token: number; fields: string[] }>({ token: 0, fields: [] });
  const [savingDraft, setSavingDraft] = useState(false);
  const [submittingSchedule, setSubmittingSchedule] = useState(false);
  // React state is applied after this click handler returns. Keep an immediate
  // guard as well, so rapid repeated clicks cannot start duplicate schedules
  // while an async partner lookup is still running.
  const submittingScheduleRef = useRef(false);
  /** A refused request is explained in the interface language, never as the server's English text. */
  const failureText = (cause: Error) =>
    isAxiosError(cause)
      ? i18n
        ? safeApiErrorMessage(cause, i18n.locale, i18n.t, apiErrorMessage(cause))
        : apiErrorMessage(cause)
      : cause.message;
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
      if (changedIds.length === 1) { askPublishNow(changedIds[0]); return false; }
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
    if (placementChannelIds.length && !productsReady) return fail(i18n?.t("telegramPosts.errors.formatsLoading") ?? FORMATS_LOADING_FALLBACK);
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
      const payload = buildCrossPromotionPlanPayload({
        kind, initial, state, effectiveTitle, advertiserId, allowPending, deferred, deferredExits, canSaveDraft,
        uniqueLinks, ownPosts, publicationPost, publisherPlacements, additionalPlacements,
        mainPublicationId: desiredPlacements[0].id, resolvedTarget,
        partnerPlacements: partnerIds.map((id) => placement(id, partnerSettings, partnerDate)),
      });
      if (!payload) return false;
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
  return { submit, saveDraft, savingDraft, submittingSchedule, showValidationErrors, setShowValidationErrors, validationReveal };
}
