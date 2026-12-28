import type { PrismaService } from '../../../prisma/prisma.service';
import { organicManagedPostWhere } from './telegram-managed-draft-editorial';
import { publicationScheduleLocalDateFormatter } from './telegram-publication-schedule-times';
import {
  contentDayNumber,
  readAutopilotCadence,
} from './telegram-ai-posting-autopilot-policy';

type Scope = { workspaceId: string; telegramChannelId: string };
type Cadence = Awaited<ReturnType<typeof readAutopilotCadence>>;
const PADDING = 36 * 60 * 60_000;

/** Only automatic choices spend the remaining daily allowance. A manual schedule bypasses this. */
export async function automaticContentSlots<
  T extends { scheduledAt: Date | string },
>(
  db: PrismaService,
  scope: Scope,
  timezone: string,
  candidates: T[],
  plan: Date[],
  cadence?: Cadence,
) {
  if (!candidates.length) return [];
  const formatter = publicationScheduleLocalDateFormatter(timezone);
  const day = (at: Date) => contentDayNumber(at, formatter);
  const times = plan.map(Number);
  // Include earlier publications today and off-grid posts beyond the last slot.
  const range = {
    gte: new Date(times.reduce((a, b) => Math.min(a, b)) - PADDING),
    lt: new Date(times.reduce((a, b) => Math.max(a, b)) + PADDING),
  };
  const movedFrom = {
    ...scope,
    status: 'SCHEDULED' as const,
    reason: 'before_schedule',
    scheduledAt: range,
  };
  const posts = await db.telegramManagedPost.findMany({
    where: {
      ...organicManagedPostWhere(scope),
      status: { in: ['SCHEDULED', 'PUBLISHING', 'PUBLISHED'] },
      AND: [
        {
          OR: [
            { scheduledAt: range },
            { publishedAt: range },
            { scheduleTargetAt: range },
            // A move may have put the post entirely outside this preview.
            { status: 'SCHEDULED', revisions: { some: movedFrom } },
            { scheduleIntentTimes: { hasSome: plan } },
          ],
        },
      ],
    },
    select: {
      scheduledAt: true,
      publishedAt: true,
      scheduleTargetAt: true,
      scheduleIntentTimes: true,
      revisions: {
        where: movedFrom,
        select: { scheduledAt: true },
      },
    },
  });
  const held = new Set<number>();
  const counts = new Map<number, number>();
  for (const post of posts) {
    const at = post.scheduleTargetAt ?? post.scheduledAt ?? post.publishedAt;
    if (!at) continue;
    const date = day(at);
    counts.set(date, (counts.get(date) ?? 0) + 1);
    // LOCAL moves leave a before_schedule revision. Native moves retain their intent chain.
    held.add(+at);
    for (const previous of post.scheduleIntentTimes ?? []) held.add(+previous);
    for (const revision of post.revisions)
      if (revision.scheduledAt) held.add(+revision.scheduledAt);
  }

  // Autopilot candidates already come from the deduplicated channel plan.
  if (cadence && !counts.size) return candidates;
  const assigned = cadence ?? (await readAutopilotCadence(db, scope));
  const limits = new Map<number, number>();
  if (!assigned.weeklySlotsMax)
    for (const time of new Set(times)) {
      const date = day(new Date(time));
      limits.set(date, (limits.get(date) ?? 0) + 1);
    }
  return candidates.filter((slot) => {
    const at = new Date(slot.scheduledAt);
    if (held.has(+at)) return false;
    const date = day(at);
    // The calendar may have its own slots without an assigned publication schedule.
    const limit = assigned.weeklySlotsMax
      ? assigned.limitOnDay(date)
      : limits.get(date)!;
    const count = counts.get(date) ?? 0;
    if (count >= limit) return false;
    counts.set(date, count + 1);
    return true;
  });
}
