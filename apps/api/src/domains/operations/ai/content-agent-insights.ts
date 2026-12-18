export interface ContentPostResult {
  postDate: Date;
  viewsCount: number | null;
  hasMedia: boolean;
}

export interface ContentInsights {
  sampleSize: number;
  bestHoursUtc: number[];
  mediaLift: number | null;
}

export const MIN_POSTS_PER_BUCKET = 3;
const TOP_HOURS = 3;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Retention-style insights from past posts: best hours and how much media helps (median ratio). */
export function analyzePostResults(
  posts: ContentPostResult[],
): ContentInsights {
  const counted = posts.filter(
    (p): p is ContentPostResult & { viewsCount: number } =>
      p.viewsCount !== null && p.viewsCount > 0,
  );
  const byHour = new Map<number, number[]>();
  for (const p of counted) {
    const hour = p.postDate.getUTCHours();
    byHour.set(hour, [...(byHour.get(hour) ?? []), p.viewsCount]);
  }
  const bestHoursUtc = [...byHour.entries()]
    .filter(([, views]) => views.length >= MIN_POSTS_PER_BUCKET)
    .map(([hour, views]) => ({ hour, score: median(views) }))
    .sort((a, b) => b.score - a.score || a.hour - b.hour)
    .slice(0, TOP_HOURS)
    .map((x) => x.hour);
  const withMedia = counted.filter((p) => p.hasMedia).map((p) => p.viewsCount);
  const without = counted.filter((p) => !p.hasMedia).map((p) => p.viewsCount);
  const mediaLift =
    withMedia.length >= MIN_POSTS_PER_BUCKET &&
    without.length >= MIN_POSTS_PER_BUCKET
      ? median(withMedia) / median(without)
      : null;
  return { sampleSize: counted.length, bestHoursUtc, mediaLift };
}

/** A thin new sample must not erase what an earlier, larger run learned. */
export function mergeInsights(
  previous: ContentInsights | null,
  next: ContentInsights,
): ContentInsights {
  if (!previous) return next;
  return {
    sampleSize: next.sampleSize,
    bestHoursUtc: next.bestHoursUtc.length
      ? next.bestHoursUtc
      : previous.bestHoursUtc,
    mediaLift: next.mediaLift ?? previous.mediaLift,
  };
}
