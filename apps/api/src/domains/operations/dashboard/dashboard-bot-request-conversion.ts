import {
  requestActivities,
  requestLinks,
  type RequestLink,
} from './dashboard-request-links';
import type { DashboardTrafficKind } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  dashboardRecognitionRange,
  dashboardWallClock,
} from './dashboard-ad-sale-recognition';

/** Join requests per day: all tracked links and those that came through the bot. */
type DayTotals = { total: number; bot: number };
type TrafficRows = Array<{
  kind: DashboardTrafficKind;
  activity?: { requests: number | null };
}>;
/** Days that were fully computed this long after they ended no longer change. */
const SETTLE_MS = 6 * 3_600_000;
/** A not yet settled stored day is recomputed at most this often. */
const REFRESH_MS = 10 * 60_000;
/** Today is light-weight and cached in memory for this long. */
const TODAY_TTL_MS = 60_000;
/** One request computes at most this many missing past days; older ones show "since". */
export const MAX_COMPUTED_DAYS = 120;

// Separate workspace-wide aggregates from the former active-channel rows.
const storedDay = (day: string) => '2:' + day.replaceAll('-', '');
const linkCache = new Map<string, { at: number; links: RequestLink[] }>();
/** One entry per workspace and zone: yesterday's key is overwritten, not kept. */
export const TODAY_CACHE_LIMIT = 500;
const todayCache = new Map<
  string,
  { day: string; at: number; totals: DayTotals }
>();
function rememberToday(
  cacheKey: string,
  day: string,
  at: number,
  totals: DayTotals,
) {
  todayCache.delete(cacheKey);
  todayCache.set(cacheKey, { day, at, totals });
  // Map keeps insertion order, so the first key is the least recently written.
  while (todayCache.size > TODAY_CACHE_LIMIT) {
    todayCache.delete(todayCache.keys().next().value as string);
  }
}
export const todayCacheSize = () => todayCache.size;
const earliestCache = new Map<string, string>();
const zoned = (workspaceId: string, timezone: string) =>
  JSON.stringify([workspaceId, timezone]);
export function resetBotRequestConversionCache() {
  linkCache.clear();
  todayCache.clear();
  earliestCache.clear();
}

const key = (date: Date) => date.toISOString().slice(0, 10);
const utc = (day: string) => new Date(`${day}T00:00:00.000Z`);
const addDays = (day: string, count: number) =>
  key(new Date(+utc(day) + count * 86_400_000));

/** Pure formula: share of requests that went through the bot; null when there are no requests. */
export function botRequestShare(total: number, bot: number) {
  return total > 0 ? Math.min(1, bot / total) : null;
}

const sumRows = (rows: TrafficRows): DayTotals => {
  let total = 0;
  let bot = 0;
  for (const row of rows) {
    const requests = Math.round(row.activity?.requests ?? 0);
    total += requests;
    if (row.kind === 'BOT') bot += requests;
  }
  return { total, bot };
};

async function earliestDay(
  prisma: PrismaService,
  workspaceId: string,
  timezone: string,
) {
  const cached = earliestCache.get(zoned(workspaceId, timezone));
  if (cached) return cached;
  const first = await prisma.telegramInviteLinkSnapshot.aggregate({
    where: { workspaceId },
    _min: { syncedAt: true },
  });
  const at = first._min.syncedAt;
  if (!at) return null;
  const day = key(dashboardWallClock(at, timezone));
  earliestCache.set(zoned(workspaceId, timezone), day);
  return day;
}

/**
 * Bot request conversion for a period = requests that came through the bot /
 * all join requests of the workspace's channels. Past days are read from the
 * `DashboardBotRequestDay` aggregates (computed once from the stored link
 * snapshots, then reused); today is a light query behind a short in-memory TTL.
 * `since` is set when stored data starts after the period start.
 */
export async function readBotRequestConversion(
  prisma: PrismaService,
  input: {
    workspaceId: string;

    range: { from: Date; to: Date };
    timezone: string;
    now: Date;
  },
) {
  const { workspaceId, range, timezone, now } = input;
  const empty = { total: 0, bot: 0, conversion: null, since: null };
  const today = key(dashboardWallClock(now, timezone));
  const first = key(range.from);
  const last = key(range.to) < today ? key(range.to) : today;
  const earliest = await earliestDay(prisma, workspaceId, timezone);
  if (!earliest || last < first || last < earliest) return empty;

  const start = first < earliest ? earliest : first;
  const window = (day: string) => {
    const instant = dashboardRecognitionRange(
      utc(day),
      day === last && last < today
        ? range.to
        : new Date(`${day}T23:59:59.999Z`),
      timezone,
    );
    return { from: instant.gte, to: day === today ? now : instant.lte };
  };
  const partialPast =
    last < today && range.to.toISOString().slice(11) !== '23:59:59.999Z';
  const pastLast = last === today || partialPast ? addDays(last, -1) : last;
  const stored = new Map(
    start <= pastLast
      ? (
          await prisma.dashboardBotRequestDay.findMany({
            where: {
              workspaceId,
              timezone,
              day: { gte: storedDay(start), lte: storedDay(pastLast) },
            },
          })
        ).map((row) => [row.day, row])
      : [],
  );

  // Newest first so that a bounded backfill always keeps the freshest days.
  const totals = new Map<string, DayTotals>();
  const toCompute: string[] = [];
  let since = start;
  const needToday = last === today;
  const cachedToday = todayCache.get(zoned(workspaceId, timezone));
  const todayCached = cachedToday?.day === today ? cachedToday : undefined;
  const todayFresh =
    needToday && todayCached && now.getTime() - todayCached.at < TODAY_TTL_MS;
  if (needToday) {
    if (todayFresh) totals.set(today, todayCached.totals);
    else toCompute.push(today);
  }
  if (partialPast) toCompute.push(last);
  let budget = MAX_COMPUTED_DAYS;
  for (let day = pastLast; day >= start; day = addDays(day, -1)) {
    const row = stored.get(storedDay(day));
    const settled = row && +row.computedAt >= +window(day).to + SETTLE_MS;
    if (row && (settled || now.getTime() - +row.computedAt < REFRESH_MS)) {
      totals.set(day, { total: row.totalRequests, bot: row.botRequests });
    } else if (budget > 0) {
      budget -= 1;
      toCompute.push(day);
    } else {
      since = addDays(day, 1);
      break;
    }
  }

  const cacheKey = JSON.stringify([workspaceId, timezone, first, last]);
  const cached = linkCache.get(cacheKey);
  const links =
    cached && +now - cached.at < TODAY_TTL_MS
      ? cached.links
      : await requestLinks(
          prisma,
          workspaceId,
          window(first).from,
          window(last).to,
        );
  if (links !== cached?.links) {
    const [oldest] = linkCache.keys();
    if (linkCache.size >= 64 && oldest) linkCache.delete(oldest);
    linkCache.set(cacheKey, { at: +now, links });
  }
  if (toCompute.length) {
    const results = await requestActivities(
      prisma,
      workspaceId,
      links,
      toCompute.map(window),
    );
    const fresh = toCompute.map(
      (day, index) => [day, sumRows(results[index] ?? [])] as const,
    );
    for (const [day, value] of fresh) totals.set(day, value);
    if (needToday && !todayFresh) {
      rememberToday(
        zoned(workspaceId, timezone),
        today,
        now.getTime(),
        totals.get(today)!,
      );
    }
    const past = fresh.filter(([day]) => day <= pastLast);
    if (past.length) {
      await prisma.dashboardBotRequestDay.deleteMany({
        where: {
          workspaceId,
          timezone,
          day: { in: past.map(([day]) => storedDay(day)) },
        },
      });
      await prisma.dashboardBotRequestDay.createMany({
        data: past.map(([day, value]) => ({
          workspaceId,
          timezone,
          day: storedDay(day),
          totalRequests: value.total,
          botRequests: value.bot,
          computedAt: now,
        })),
        skipDuplicates: true,
      });
    }
  }

  let total = 0;
  let bot = 0;
  const from = window(since === start ? first : since).from;
  const to = window(last).to;
  for (const link of links) {
    if (
      !link.requests ||
      !link.opened ||
      !link.observed ||
      link.opened < from ||
      link.observed > to
    )
      continue;
    // Same-day opening balances already contribute to the daily delta.
    if (
      key(dashboardWallClock(link.opened, timezone)) ===
      key(dashboardWallClock(link.observed, timezone))
    )
      continue;
    total += link.requests;
    if (link.bot) bot += link.requests;
  }
  for (const [day, value] of totals) {
    if (day < since) continue;
    total += value.total;
    bot += value.bot;
  }
  return {
    total,
    bot,
    conversion: botRequestShare(total, bot),
    since: since > first ? since : null,
  };
}
