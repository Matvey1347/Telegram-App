import type {
  CrossPromotionPlanKind,
  TelegramAdProduct,
  TelegramSystemBotPostDraft,
} from "@telegram-system/shared";
import type { CrossPromotionModalDraft } from "./cross-promotion-plan-draft";
import type { CrossPromotionPlacementSettingsValue } from "./cross-promotion-placement-settings";

type CrossPromotionForm = Pick<
  CrossPromotionModalDraft,
  | "title"
  | "publisherIds"
  | "targets"
  | "post"
  | "additionalPublisherPosts"
  | "date"
  | "time"
  | "publisherSettings"
  | "outboundMode"
  | "outboundPost"
>;

export function hasCrossPromotionPostContent(post: TelegramSystemBotPostDraft) {
  return Boolean(
    post.text.trim() || post.imageUrls.length || post.mediaItems?.length,
  );
}

type SubmitArgs = {
  form: CrossPromotionForm;
  kind: CrossPromotionPlanKind;
  productsByChannelId: Readonly<
    Record<string, readonly Pick<TelegramAdProduct, "id">[]>
  >;
  desiredPlacements: ReadonlyArray<{
    placements: ReadonlyArray<{ scheduledAt: string }>;
  }>;
  publicationPost: TelegramSystemBotPostDraft | undefined | null;
  ownPosts: ReadonlyArray<TelegramSystemBotPostDraft | undefined | null>;
};

/** Names of the fields that block submitting, so the error can say what to fix. */
export function invalidCrossPromotionFields({
  form,
  kind,
  productsByChannelId,
  desiredPlacements,
  publicationPost,
  ownPosts,
}: SubmitArgs): string[] {
  const invalid: string[] = [];
  // "Own channels" has no format selector in the UI, so a format is never required there.
  const hasFormats = (ids: string[], settings: CrossPromotionPlacementSettingsValue) =>
    kind === "OWN_CHANNELS" ||
    ids.every((id) => !productsByChannelId[id]?.length || Boolean(settings.formatIds[id]));

  if (!form.title.trim()) invalid.push("Title");
  if (!form.publisherIds.length) invalid.push("Publishing channel");
  if (!form.date) invalid.push("Date");
  if (!form.time) invalid.push("Time");
  if (!publicationPost || ownPosts.some((post) => !post)) invalid.push("Publication post");
  if (desiredPlacements.some(({ placements }) => placements.some(({ scheduledAt }) => !scheduledAt))) {
    invalid.push("Date and time");
  }
  if (!hasFormats(form.publisherIds, form.publisherSettings)) invalid.push("Ad format");
  if (form.additionalPublisherPosts?.some(({ post, settings }) =>
    !hasCrossPromotionPostContent(post) || !hasFormats(form.publisherIds, settings)
  )) invalid.push("Additional publication");

  if (kind === "DIRECT_MUTUAL") {
    if (!hasCrossPromotionPostContent(form.post)) invalid.push("Post text");
    if (form.targets.some((target) =>
      !target.telegramChannelId || !target.inviteLinkId || (form.outboundMode === "PROMO" && !target.promoId)
    )) invalid.push("Partner channel, invite link or promo");
    if (form.targets.length && form.outboundMode === "CUSTOM" && !hasCrossPromotionPostContent(form.outboundPost)) {
      invalid.push("Outbound post");
    }
  }

  return invalid;
}

export function canSubmitCrossPromotion(args: SubmitArgs): boolean {
  return invalidCrossPromotionFields(args).length === 0;
}
