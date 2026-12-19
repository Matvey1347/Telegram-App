export interface ContentPostResult {
  postDate: Date;
  viewsCount: number | null;
  hasMedia: boolean;
}

export interface ContentInsights {
  sampleSize: number;
  bestHoursUtc: number[];
  mediaLift: number | null;
  /** Share of joiners lost over the period (left / joined); absent in runs stored before retention. */
  churnRatio?: number | null;
}

export interface RetentionPoint {
  date: Date;
  seriesLabel: string;
  value: number;
}

export const MIN_POSTS_PER_BUCKET = 3;
const MIN_RETENTION_DAYS = 7;
const MIN_RETENTION_JOINED = 30;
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

/** Left/joined over days where Telegram reported both; null when the sample is too thin to trust. */
export function analyzeRetention(points: RetentionPoint[]): number | null {
  const byDay = new Map<string, { joined?: number; left?: number }>();
  for (const p of points) {
    const label = p.seriesLabel.toLowerCase();
    if (label !== 'joined' && label !== 'left') continue;
    const key = p.date.toISOString().slice(0, 10);
    const day = byDay.get(key) ?? {};
    day[label] = Math.abs(p.value);
    byDay.set(key, day);
  }
  let days = 0;
  let joined = 0;
  let left = 0;
  for (const day of byDay.values()) {
    if (day.joined === undefined || day.left === undefined) continue;
    days += 1;
    joined += day.joined;
    left += day.left;
  }
  if (days < MIN_RETENTION_DAYS || joined < MIN_RETENTION_JOINED) return null;
  return left / joined;
}

/** A thin new sample must not erase what an earlier, larger run learned. */
export function mergeInsights(
  previous: ContentInsights | null,
  next: ContentInsights,
): ContentInsights {
  if (!previous) return next;
  const ratio = next.churnRatio ?? previous.churnRatio;
  const churn = ratio === undefined ? {} : { churnRatio: ratio };
  return {
    sampleSize: next.sampleSize,
    bestHoursUtc: next.bestHoursUtc.length
      ? next.bestHoursUtc
      : previous.bestHoursUtc,
    mediaLift: next.mediaLift ?? previous.mediaLift,
    ...churn,
  };
}
