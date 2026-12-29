type PromoPost = {
  text?: string | null;
  imageData?: string | null;
  imageUrls?: string[] | null;
  mediaItems?: unknown;
};
type PostPlan = 'LATER' | 'NONE';

/** Buttons alone are not a post: Telegram has nothing to send. */
function hasPost(post: PromoPost) {
  return Boolean(
    post.text?.trim() ||
    post.imageData ||
    post.imageUrls?.some((url) => url.trim()) ||
    (Array.isArray(post.mediaItems) && post.mediaItems.length),
  );
}

/** A promo has a post or the reason it has none, never both. `undefined` leaves the saved one as it is. */
export function promoPostPlan(
  dto: PromoPost & { postPlan?: PostPlan | null },
  stored: PromoPost = {},
): PostPlan | null | undefined {
  const mediaGiven =
    dto.mediaItems !== undefined || dto.imageUrls !== undefined;
  const post = {
    text: dto.text ?? stored.text,
    imageUrls: dto.imageUrls ?? stored.imageUrls,
    mediaItems: dto.mediaItems ?? stored.mediaItems,
    // New media replaces the single picture an old promo keeps.
    imageData:
      dto.imageData !== undefined
        ? dto.imageData
        : mediaGiven
          ? null
          : stored.imageData,
  };
  return hasPost(post) ? null : dto.postPlan;
}
