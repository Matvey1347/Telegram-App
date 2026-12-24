import { TelegramManagedPostStatus } from '@prisma/client';
import type { TelegramPostPlannerAssignment } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { zonedDateTimeToUtc } from '../telegram-ad-sales/domain/timezone';
import { slotsOutsideAdTops } from './telegram-ad-tops';
import type { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { plannerDateKeyFromInput } from './telegram-post-calendar-planner-utils';
import { telegramPostsBadRequest } from './telegram-posts.errors';

/** A post about to go out is not taken off the schedule: putting it back could miss its time. */
const LEAD_MS = 10 * 60_000;

type Scope = { workspaceId: string; telegramChannelId: string };
type RerollablePost = Awaited<ReturnType<typeof readRerollablePosts>>[number];

/** The bounds of a local day that is not over yet. */
export function futurePlannerDay(date: string, timezone: string) {
  const day = plannerDateKeyFromInput(date, timezone);
  const next = new Date(`${day}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const dayStart = zonedDateTimeToUtc(day, '00:00', timezone);
  const dayEnd = zonedDateTimeToUtc(
    next.toISOString().slice(0, 10),
    '00:00',
    timezone,
  );
  if (+dayEnd <= Date.now())
    throw telegramPostsBadRequest(
      'TELEGRAM_POST_SCHEDULE_IN_PAST',
      'Only future planner days can be rerolled',
    );
  return { day, dayStart, dayEnd };
}

/** Auto-planned posts of the day that may give up their place; posts under a sold ad stay where they are. */
export async function readRerollablePosts(
  prisma: PrismaService,
  scope: Scope,
  dayStart: Date,
  dayEnd: Date,
) {
  const posts = await prisma.telegramManagedPost.findMany({
    where: {
      ...scope,
      status: TelegramManagedPostStatus.SCHEDULED,
      plannerRunId: { not: null },
      plannerSlotId: { not: null },
      adSalePlacements: { none: {} },
      scheduledAt: {
        gte: new Date(Math.max(+dayStart, Date.now() + LEAD_MS)),
        lt: dayEnd,
      },
    },
    orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      title: true,
      scheduledAt: true,
      publicationSlotId: true,
      publishMode: true,
      scheduleMode: true,
      botOnlySchedule: true,
    },
  });
  return slotsOutsideAdTops(
    prisma,
    scope,
    posts.map((post) => ({ ...post, scheduledAt: post.scheduledAt! })),
  );
}

/**
 * Puts a ready plan in place of the current posts. Only posts the plan touches
 * leave the schedule. Whatever fails after that, every time left empty gets a
 * withdrawn post back, so the day never ends up with fewer posts.
 */
export async function replacePlannedPosts<Result>(input: {
  prisma: PrismaService;
  publication: Pick<
    TelegramManagedPostPublicationService,
    'returnManagedPostToDraft' | 'scheduleManagedPost'
  >;
  userId: string;
  scope: Scope;
  posts: RerollablePost[];
  assignments: TelegramPostPlannerAssignment[];
  schedule: () => Promise<Result>;
}): Promise<Result> {
  const { publication, userId, scope, posts, assignments } = input;
  const channelId = scope.telegramChannelId;
  const plan = new Map(
    assignments.map((item) => [+new Date(item.scheduledAt), item.postId]),
  );
  const planned = new Set(plan.values());
  const withdrawn = posts.filter(({ id, scheduledAt }) => {
    const next = plan.get(+scheduledAt);
    return next !== id && (next !== undefined || planned.has(id));
  });
  let result: Result;
  try {
    for (const post of withdrawn)
      await publication.returnManagedPostToDraft(userId, channelId, post.id);
    result = await input.schedule();
  } catch (error) {
    await refillEmptyTimes();
    throw error;
  }
  await refillEmptyTimes();
  return result;

  async function refillEmptyTimes() {
    if (!withdrawn.length) return;
    const times = new Set([
      ...withdrawn.map((post) => +post.scheduledAt),
      ...plan.keys(),
    ]);
    // The database says what really happened; a failed call may still have worked.
    const live = await input.prisma.telegramManagedPost.findMany({
      where: {
        ...scope,
        status: { in: ['SCHEDULED', 'PUBLISHING', 'PUBLISHED'] },
        OR: [
          { id: { in: withdrawn.map((post) => post.id) } },
          { scheduledAt: { in: [...times].map((time) => new Date(time)) } },
        ],
      },
      select: { id: true, scheduledAt: true },
    });
    for (const post of live) times.delete(+(post.scheduledAt ?? 0));
    const homeless = withdrawn.filter(
      (post) => !live.some(({ id }) => id === post.id),
    );
    // Its own time first, then a time another post left empty.
    const places = homeless.map((post) =>
      times.delete(+post.scheduledAt) ? +post.scheduledAt : null,
    );
    const failed: string[] = [];
    for (const [index, post] of homeless.entries()) {
      const own = places[index] !== null;
      const time = places[index] ?? [...times][0];
      if (time === undefined) continue;
      times.delete(time);
      try {
        await publication.scheduleManagedPost(
          userId,
          channelId,
          post.id,
          {
            scheduledAt: new Date(time).toISOString(),
            ...(own && post.publicationSlotId
              ? { publicationSlotId: post.publicationSlotId }
              : {}),
            ...(post.publishMode === 'CAPTION_THEN_TEXT'
              ? { longTextMode: 'CAPTION_THEN_TEXT' as const }
              : {}),
          },
          undefined,
          post.scheduleMode === 'LOCAL' && post.botOnlySchedule,
        );
      } catch {
        failed.push(post.title);
      }
    }
    if (failed.length)
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_PUBLISH_FAILED',
        `Posts left without a schedule: ${failed.join(', ')}`,
        { count: failed.length },
      );
  }
}
