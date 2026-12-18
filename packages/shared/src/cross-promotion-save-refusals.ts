/**
 * The only place that names why saving a mutual promotion (VP) is refused:
 * code, HTTP status and the English fallback. The API throws these codes; the
 * texts users read are the `TELEGRAM_POSTS_ERROR_KEYS` entries of the same
 * codes (en and ru locale catalogs, see `error-codes-catalog.test.ts`).
 */
export const CROSS_PROMOTION_SAVE_REFUSALS = {
  CROSS_PROMOTION_UNSENT_SLOT_CHANGE: {
    status: 400,
    en: "This post has not been published yet, so it can't be moved or removed with this save. Change it in the post's own schedule so Telegram is updated too.",
  },
  CROSS_PROMOTION_PLAN_HELD: {
    status: 409,
    en: "This promotion is being changed right now. Try again in a moment.",
  },
  CROSS_PROMOTION_PLAN_CANCELLED: {
    status: 400,
    en: "This promotion is cancelled and can no longer be edited.",
  },
  CROSS_PROMOTION_PLAN_CHANGED: {
    status: 409,
    en: "The promotion changed while you were editing. Reload it and try again.",
  },
} as const;

export type CrossPromotionSaveRefusalCode =
  keyof typeof CROSS_PROMOTION_SAVE_REFUSALS;
