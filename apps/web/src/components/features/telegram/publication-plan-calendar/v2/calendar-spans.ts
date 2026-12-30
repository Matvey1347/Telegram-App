import type { Event } from "./calendar-data";

/** One tile: the releases it holds, each release being the same minute on several channels. */
export type Card = Event[][];

export const isAhead = (e: Event, now: number) => Date.parse(e.scheduledAt) > now;

/** A VP that lasts several days, by its plan. */
export function longVp([[e]]: Card) {
  return e.kind === "VP" && (e.crossPromotionDay?.count ?? 1) > 1 ? e.crossPromotionPlanId : undefined;
}
