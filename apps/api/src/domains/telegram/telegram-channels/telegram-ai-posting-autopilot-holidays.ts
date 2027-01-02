import type { Prisma } from '@prisma/client';
import type { TelegramPublicationSlotOccurrence } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { utcTimeKey } from '../telegram-ad-sales/domain/timezone';
import {
  draftDateWindow,
  isHolidayWindow,
  slotLocalDay,
} from './telegram-ai-posting-date-window';
import { channelHolidays } from './telegram-ai-posting-postcard-calendar';
import { organicManagedPostWhere } from './telegram-managed-draft-editorial';
import type { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { UnresolvedManagedPostLinksError } from './telegram-posts.errors';

type Scope = { workspaceId: string; telegramChannelId: string };
type Slot = TelegramPublicationSlotOccurrence;

const DAY_MS = 86_400_000;
/** A post this close to its time is left alone. */
const REPLACE_LEAD_MS = 60 * 60_000;
const GREETING_FROM = '08:00';

const holidayPostWhere = {
  aiPostingGeneration: {
    is: {
      modelUsage: { path: ['dateWindow', 'date'], string_starts_with: '2' },
    },
  },
} satisfies Prisma.TelegramManagedPostWhereInput;

const holidayOf = (post: {
  aiPostingGeneration?: { modelUsage: unknown } | null;
}) => {
  const window = draftDateWindow(post.aiPostingGeneration?.modelUsage);
  return isHolidayWindow(window) ? window.date : undefined;
};

/** The channel's holidays within the horizon that have no post yet, in any state. */
export async function missingHolidays(
  prisma: PrismaService,
  scope: Scope,
  from: Date,
  through: Date,
  timezone: string,
) {
  const holidays = channelHolidays(
    scope.telegramChannelId,
    from,
    through,
    timezone,
  );
  if (!holidays.length) return [];
  const posts = await prisma.telegramManagedPost.findMany({
    where: { ...scope, ...holidayPostWhere },
    select: { aiPostingGeneration: { select: { modelUsage: true } } },
  });
  const ready = new Set(posts.map(holidayOf));
  return holidays.filter(({ date }) => !ready.has(date));
}

function groupBy<T>(items: T[], key: (item: T) => string | undefined) {
  const groups = new Map<string | undefined, T[]>();
  for (const item of items)
    groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
}

/** A greeting belongs to the first hours of the day, not to a slot after midnight. */
function firstDaytime<T>(items: T[], at: (item: T) => Date, timezone: string) {
  const sorted = [...items].sort((left, right) => +at(left) - +at(right));
  return (
    sorted.find((item) => utcTimeKey(at(item), timezone) >= GREETING_FROM) ??
    sorted.at(-1)
  );
}

/**
 * Puts every ready holiday draft on its own day, one per holiday. It takes an open slot of the
 * day's plan; on a full day it takes the time of one ordinary automatic post, which returns to
 * drafts. Ads, mutual promotions and posts a person wrote are never moved.
 */
export async function placeHolidayDrafts(input: {
  prisma: PrismaService;
  publication: Pick<
    TelegramManagedPostPublicationService,
    'scheduleManagedPostForUser' | 'replaceScheduledPost'
  >;
  scope: Scope;
  userId: string;
  viaBot: boolean;
  draftWhere: Prisma.TelegramManagedPostWhereInput;
  slots: Slot[];
  /** Keeps only slots that are still free within the daily plan. */
  allowed: (slots: Slot[]) => Promise<Slot[]>;
  /** False stops the step: the run lost its lease. */
  before: (draftId: string) => Promise<boolean>;
  skipped: (draftId: string) => Promise<boolean>;
  placed: (
    draftId: string,
    scheduledAt: string,
    scheduleMode?: string | null,
  ) => void;
}) {
  const { prisma, publication, scope, userId } = input;
  const errors: unknown[] = [];
  const byDay = groupBy(input.slots, ({ scheduledAt, timezone }) =>
    slotLocalDay(scheduledAt, timezone),
  );
  if (!byDay.size) return errors;
  const drafts = await prisma.telegramManagedPost.findMany({
    where: {
      ...input.draftWhere,
      ...holidayPostWhere,
      // A person took it off its day: the autopilot does not argue.
      revisions: { none: { reason: 'before_return_to_draft' } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      updatedAt: true,
      aiPostingGeneration: { select: { modelUsage: true } },
    },
  });
  for (const [date, ready] of groupBy(drafts, (draft) => holidayOf(draft))) {
    const daySlots = date && byDay.get(date);
    if (!daySlots) continue;
    const { timezone } = daySlots[0];
    const posts = (
      await prisma.telegramManagedPost.findMany({
        where: {
          ...organicManagedPostWhere(scope),
          status: { in: ['SCHEDULED', 'PUBLISHING', 'PUBLISHED'] },
          origin: 'SYSTEM',
          aiPostingGeneration: { isNot: null },
          scheduledAt: {
            gte: new Date(Date.parse(date) - DAY_MS),
            lt: new Date(Date.parse(date) + 2 * DAY_MS),
          },
        },
        select: {
          id: true,
          status: true,
          scheduledAt: true,
          scheduleTargetAt: true,
          botAdLink: { select: { id: true } },
          aiPostingGeneration: { select: { modelUsage: true } },
        },
      })
    ).filter(
      ({ scheduledAt }) =>
        scheduledAt && slotLocalDay(scheduledAt, timezone) === date,
    );
    if (posts.some((post) => holidayOf(post) === date)) continue;
    for (const draft of ready) {
      const open = firstDaytime(
        await input.allowed(
          daySlots.filter(({ state }) => state === 'AVAILABLE'),
        ),
        (slot) => new Date(slot.scheduledAt),
        timezone,
      );
      const ordinary = open
        ? undefined
        : firstDaytime(
            posts.filter(
              (post) =>
                post.status === 'SCHEDULED' &&
                !post.scheduleTargetAt &&
                !post.botAdLink &&
                +post.scheduledAt! > Date.now() + REPLACE_LEAD_MS,
            ),
            (post) => post.scheduledAt!,
            timezone,
          );
      const scheduledAt =
        open?.scheduledAt ?? ordinary?.scheduledAt?.toISOString();
      if (!scheduledAt) break;
      if (!(await input.before(draft.id))) return errors;
      try {
        const scheduled = open
          ? await publication.scheduleManagedPostForUser(
              userId,
              scope.telegramChannelId,
              draft.id,
              {
                scheduledAt,
                publicationSlotId: open.slotId,
                longTextMode: 'CAPTION_THEN_TEXT',
              },
              undefined,
              input.viaBot,
            )
          : await publication.replaceScheduledPost(
              userId,
              scope.telegramChannelId,
              ordinary!.id,
              {
                draftId: draft.id,
                draftUpdatedAt: draft.updatedAt.toISOString(),
                scheduledAt,
              },
            );
        input.placed(draft.id, scheduledAt, scheduled.scheduleMode);
        break;
      } catch (error) {
        // A draft with a dead link gives its day to the next one.
        if (error instanceof UnresolvedManagedPostLinksError && await input.skipped(draft.id)) continue;
        errors.push(error);
        break;
      }
    }
  }
  return errors;
}
