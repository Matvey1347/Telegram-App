/**
 * What a sale chooses for one placement (owner's rule, 2026-12-24): how long the
 * ad stays in the feed and how long on top. One hour on top is the default and
 * any other time is an explicit choice; the feed may be one the channel has no
 * format for, then the price is written by hand and the price list stays as is.
 */
export const AD_FEED_HOURS = [24, 48, 72] as const;
export const AD_DEFAULT_TOP_MINUTES = 60;
export const AD_MAX_TOP_MINUTES = 24 * 60;
export const PERMANENT_AD_FORMAT_NAME = "No auto-delete";

/** Error code of an edit that changed the format and time: Telegram refused the time, the format is saved. `params.reason` says why. */
export const AD_FORMAT_SAVED_TIME_KEPT = "AD_FORMAT_SAVED_TIME_KEPT";

/** The ad waits in Telegram's own queue, and its current or new time is under ten minutes ahead. */
export const AD_POST_MOVE_TOO_CLOSE = "AD_POST_MOVE_TOO_CLOSE";

export type AdFormatChoice = {
  /** Minutes on top; without it the format's own time (one hour). */
  topDurationMinutes?: number | null;
  /** Read only when the placement has no format of the channel. */
  feedDurationHours?: number | null;
  isPermanent?: boolean | null;
};
