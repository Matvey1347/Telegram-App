import type {
  DashboardComparison,
  DashboardComparisonMetrics,
} from "@telegram-system/shared";

/**
 * Channel rating (docs/dashboard/CHANNEL_RATING.md). One score 0-100 per
 * channel for the selected dashboard period; every formula lives here.
 *
 * Parts (each 0-100) and weights; a missing part is dropped and the weights
 * of the others are renormalised; fewer than MIN_PARTS parts = no score.
 *  - views     30%  change of average reach versus the previous period:
 *                   -50% -> 0, +50% -> 100
 *  - payback   30%  ad revenue / money needed to replace net subscriber
 *                   loss: 0x -> 0, PAYBACK_FULL (3x) and above -> 100
 *  - unsub     25%  share of opening subscribers who left: 0% -> 100,
 *                   UNSUB_ZERO (20%) and above -> 0
 *  - price     15%  replacement cost per 1000 opening subscribers, relative
 *                   to the costliest channel: 0 -> 100, costliest -> 0
 * Class: score >= MAIN_SCORE is "main" (keep investing), the rest "overflow".
 */
export const SCORE_WEIGHTS = { views: 30, payback: 30, unsub: 25, price: 15 };
export const MIN_PARTS = 2;
export const MAIN_SCORE = 60;
export const PAYBACK_FULL = 3;
export const UNSUB_ZERO = 0.2;
const VIEWS_RANGE = 0.5;

export type ChannelPartKey = keyof typeof SCORE_WEIGHTS;
export type ChannelScore = {
  id: string;
  title: string;
  avatar: DashboardComparison["periods"][number]["channels"][number]["avatarPresentation"];
  score: number | null;
  parts: Record<ChannelPartKey, number | null>;
  /** Raw numbers behind the parts, for display. */
  raw: {
    viewsChange: number | null;
    payback: number | null;
    unsubShare: number | null;
    costPer1000: number | null;
  };
  klass: "main" | "overflow" | null;
  rank: "best" | "worst" | null;
};

const clamp = (v: number) => Math.min(100, Math.max(0, v));
const reachOf = (m: DashboardComparisonMetrics | undefined) =>
  m?.reach72 ?? m?.reach48 ?? m?.reach24 ?? null;

export function scoreChannels(data: DashboardComparison): ChannelScore[] {
  const [current, previous] = data.periods;
  if (!current) return [];
  const opening = new Map(
    data.postcardTheory?.selected.channels.map((c) => [
      c.id,
      c.startSubscribers,
    ]),
  );
  const rows = current.channels.map((channel) => {
    const m = channel.metrics;
    const before = reachOf(
      previous?.channels.find((c) => c.id === channel.id)?.metrics,
    );
    const now = reachOf(m);
    const viewsChange = now != null && before ? (now - before) / before : null;
    const base = opening.get(channel.id) || null;
    const lost = m.unsubscribed == null ? null : Math.abs(m.unsubscribed);
    const unsubShare = base && lost != null ? lost / base : null;
    const cost = m.breakEvenInvestment;
    const payback =
      m.earned == null || cost == null
        ? null
        : cost > 0
          ? m.earned / cost
          : m.earned > 0
            ? PAYBACK_FULL
            : null;
    const costPer1000 = base && cost != null ? (cost / base) * 1000 : null;
    return { channel, viewsChange, payback, unsubShare, costPer1000 };
  });
  const maxCost = Math.max(0, ...rows.map((r) => r.costPer1000 ?? 0));
  const scored = rows.map(
    ({ channel, viewsChange, payback, unsubShare, costPer1000 }) => {
      const parts: ChannelScore["parts"] = {
        views:
          viewsChange == null
            ? null
            : clamp(50 + (viewsChange / VIEWS_RANGE) * 50),
        payback: payback == null ? null : clamp((payback / PAYBACK_FULL) * 100),
        unsub:
          unsubShare == null
            ? null
            : clamp(100 - (unsubShare / UNSUB_ZERO) * 100),
        price:
          costPer1000 == null
            ? null
            : maxCost === 0
              ? 100
              : clamp(100 - (costPer1000 / maxCost) * 100),
      };
      const present = (Object.keys(parts) as ChannelPartKey[]).filter(
        (k) => parts[k] != null,
      );
      const weight = present.reduce((s, k) => s + SCORE_WEIGHTS[k], 0);
      const score =
        present.length < MIN_PARTS
          ? null
          : Math.round(
              present.reduce((s, k) => s + parts[k]! * SCORE_WEIGHTS[k], 0) /
                weight,
            );
      return {
        id: channel.id,
        title: channel.title,
        avatar: channel.avatarPresentation,
        score,
        parts,
        raw: { viewsChange, payback, unsubShare, costPer1000 },
        klass: score == null ? null : score >= MAIN_SCORE ? "main" : "overflow",
        rank: null,
      } as ChannelScore;
    },
  );
  const ranked = scored
    .filter((r) => r.score != null)
    .sort((a, b) => b.score! - a.score!);
  if (ranked.length >= 2 && ranked[0].score !== ranked.at(-1)!.score) {
    ranked[0].rank = "best";
    ranked.at(-1)!.rank = "worst";
  }
  return [
    ...ranked,
    ...scored.filter((r) => r.score == null),
  ] as ChannelScore[];
}
