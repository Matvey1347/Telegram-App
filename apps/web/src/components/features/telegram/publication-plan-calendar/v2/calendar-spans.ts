import type { Event } from "./calendar-data";

/** One tile: the releases it holds, each release being the same minute on several channels. */
export type Card = Event[][];
export type Span = { card: Card; from: number; days: number; lane: number };

export const isAhead = (e: Event, now: number) => Date.parse(e.scheduledAt) > now;

/** A VP that lasts several days, by its plan. */
export function longVp([[e]]: Card) {
  return e.kind === "VP" && (e.crossPromotionDay?.count ?? 1) > 1 ? e.crossPromotionPlanId : undefined;
}

/** A VP on neighbouring days of a week is one bar across them, so it does not read as several VPs.
 * A day apart from the others stays a tile of its own. */
export function weekSpans(week: Card[][]) {
  const runs: Omit<Span, "lane">[] = [];
  week.forEach((cards, i) => {
    for (const card of cards) {
      const plan = longVp(card);
      if (!plan) continue;
      const run = runs.find(r => longVp(r.card) === plan && r.from + r.days === i);
      if (run) { run.card = [...run.card, ...card]; run.days += 1; }
      else runs.push({ card, from: i, days: 1 });
    }
  });
  const ends: number[] = [];
  const spans = runs.filter(r => r.days > 1).map((r): Span => {
    const free = ends.findIndex(end => end <= r.from), lane = free < 0 ? ends.length : free;
    ends[lane] = r.from + r.days;
    return { ...r, lane };
  });
  return { spans, lanes: ends.length };
}
