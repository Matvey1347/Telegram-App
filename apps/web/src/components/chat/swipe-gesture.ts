export const SWIPE_BUTTON_WIDTH = 64;
/** Extra pull beyond the open panel (or this share of the row) that counts as a full swipe. */
const FULL_EXTRA = 72;
const FULL_SHARE = 0.55;
const INTENT_DISTANCE = 10;

export type SwipeOutcome = "close" | "open" | "full";

/** The first movement decides whether the pointer scrolls the list or swipes the row. */
export function dragIntent(dx: number, dy: number): "swipe" | "scroll" | undefined {
  if (Math.abs(dx) < INTENT_DISTANCE && Math.abs(dy) < INTENT_DISTANCE) return undefined;
  return Math.abs(dx) > Math.abs(dy) * 1.5 ? "swipe" : "scroll";
}

/** `offset` is the released translate (≤ 0); `panel` the width of all action buttons. */
export function swipeOutcome(offset: number, panel: number, rowWidth: number): SwipeOutcome {
  const pulled = -offset;
  if (pulled >= Math.max(panel + FULL_EXTRA, rowWidth * FULL_SHARE)) return "full";
  return pulled >= panel / 2 ? "open" : "close";
}
