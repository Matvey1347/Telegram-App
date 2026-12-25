import { Prisma } from '@prisma/client';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Period of AI Posting costs when nobody asked for another one, today included. */
export const AI_POSTING_COST_PERIOD_DAYS = 30;

export type ReadyPostCostRow = {
  readyPosts: number | bigint;
  unpricedReadyPosts: number | bigint;
  knownCost: string | null;
};

/** Columns of `ReadyPostCostRow` over the generations `g` of one channel and period. */
export const readyPostCostColumns = Prisma.sql`COUNT(*)::int AS "readyPosts",
  COUNT(*) FILTER (WHERE g."planningCost" IS NULL OR g."textCost" IS NULL OR g."imageCost" IS NULL OR g."reviewCost" IS NULL)::int AS "unpricedReadyPosts",
  COALESCE(SUM(COALESCE(g."planningCost", 0) + COALESCE(g."textCost", 0) + COALESCE(g."imageCost", 0) + COALESCE(g."reviewCost", 0) + COALESCE(g."researchCost", 0)), 0)::text AS "knownCost"`;

/** Null when there is nothing to average or a post has no confirmed price: a partial sum would look cheaper than it was. */
export function costPerReadyPost(row: ReadyPostCostRow): string | null {
  const readyPosts = Number(row.readyPosts);
  if (!readyPosts || Number(row.unpricedReadyPosts)) return null;
  return new Prisma.Decimal(row.knownCost ?? '0')
    .div(readyPosts)
    .toDecimalPlaces(12)
    .toString();
}

export function utcDate(date: Date) {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

/** First day of the default period that ends on the UTC day `end`. */
export function aiPostingCostPeriodStart(end: Date) {
  return new Date(end.getTime() - (AI_POSTING_COST_PERIOD_DAYS - 1) * DAY_MS);
}
