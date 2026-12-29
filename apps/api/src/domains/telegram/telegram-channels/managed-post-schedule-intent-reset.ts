import type { Prisma } from '@prisma/client';

/**
 * No move is pending any more. Written with every new schedule and whenever a
 * post leaves its schedule, so a later pass never brings a new schedule back to
 * a time asked for before. The new revision makes a pass already running stale.
 */
export const noScheduleIntent = {
  scheduleTargetAt: null,
  scheduleCheckAt: null,
  scheduleIntentError: null,
  scheduleIntentTimes: [] as Date[],
  scheduleIntentRevision: { increment: 1 },
} satisfies Prisma.TelegramManagedPostUncheckedUpdateInput;
