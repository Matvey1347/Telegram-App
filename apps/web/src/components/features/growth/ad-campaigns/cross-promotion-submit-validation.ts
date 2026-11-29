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
  | "partnerIds"
  | "targets"
  | "post"
  | "additionalPublisherPosts"
  | "date"
  | "time"
  | "publisherSettings"
  | "partnerSettings"
  | "outboundMode"
  | "outboundPost"
>;

export function hasCrossPromotionPostContent(post: TelegramSystemBotPostDraft) {
  return Boolean(
    post.text.trim() || post.imageUrls.length || post.mediaItems?.length,
  );
}

export function canSubmitCrossPromotion({
  form,
  kind,
  productsByChannelId,
  desiredPlacements,
  publicationPost,
  ownPosts,
}: {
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
}): boolean {
  const hasFormats = (ids: string[], settings: CrossPromotionPlacementSettingsValue) =>
    ids.every((id) => !productsByChannelId[id]?.length || Boolean(settings.formatIds[id]));

  if (
    !form.title.trim() || !form.publisherIds.length || !form.date || !form.time ||
    !publicationPost || ownPosts.some((post) => !post) ||
    desiredPlacements.some(({ placements }) => placements.some(({ scheduledAt }) => !scheduledAt)) ||
    !hasFormats(form.publisherIds, form.publisherSettings)
  ) return false;

  if (form.additionalPublisherPosts?.some(({ post, settings }) =>
    !hasCrossPromotionPostContent(post) || !hasFormats(form.publisherIds, settings)
  )) return false;

  if (form.partnerIds.length && (
    !form.targets.length || !hasFormats(form.partnerIds, form.partnerSettings)
  )) return false;

  if (kind === "DIRECT_MUTUAL") {
    if (!hasCrossPromotionPostContent(form.post)) return false;
    if (form.targets.some((target) =>
      !target.telegramChannelId || !target.inviteLinkId || (form.outboundMode === "PROMO" && !target.promoId)
    )) return false;
    if (form.targets.length && form.outboundMode === "CUSTOM" && !hasCrossPromotionPostContent(form.outboundPost)) {
      return false;
    }
  }

  return true;
}
