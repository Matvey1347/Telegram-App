import type { Prisma } from '@prisma/client';
import { StructuredBadRequestException } from '../../../common/http/structured-http-error';
import {
  publicationScheduleLocalDateFormatter,
  publicationScheduleLocalDateParts,
  publicationScheduleOccurrenceAt,
  publicationScheduleTimeAtInstant,
} from './telegram-publication-schedule-times';
import { telegramPostsBadRequest } from './telegram-posts.errors';
import { organicManagedPostWhere } from './telegram-managed-draft-editorial';

type Occurrence = {
  postId: string;
  workspaceId: string;
  channelId: string;
  scheduledAt: Date;
  publicationSlotId: string;
  exactSlot?: boolean;
};

/**
 * Posts that hold their publication time against a new one. A failed post with
 * a next attempt will still go out. Asked only when a post is being scheduled:
 * delivery and its retries never check the slot.
 */
export const publicationSlotHolderWhere = {
  OR: [
    { status: { in: ['SCHEDULED', 'PUBLISHING', 'PUBLISHED'] } },
    { status: 'FAILED', deliveryNextAttemptAt: { not: null } },
  ],
} satisfies Prisma.TelegramManagedPostWhereInput;

/** The schedule request is turned down; the post itself stays as it was. */
export class ScheduleRefusedError extends StructuredBadRequestException {}

export class PublicationSlotOccupiedError extends ScheduleRefusedError {
  constructor(message: string) {
    super({ code: 'TELEGRAM_PUBLICATION_SLOT_OCCUPIED', message });
  }
}

function matchesOccurrence(instant: Date, time: string, timezone: string) {
  const localDate = publicationScheduleLocalDateParts(
    instant,
    publicationScheduleLocalDateFormatter(timezone),
  );
  return (
    +publicationScheduleOccurrenceAt(localDate, time, timezone) === +instant
  );
}

export async function assertManagedPostPublicationSlot(
  db: Prisma.TransactionClient,
  {
    workspaceId,
    channelId,
    publicationSlotId,
    scheduledAt,
    postId,
    exactSlot,
  }: Occurrence,
) {
  const slot = await db.telegramPublicationScheduleSlot.findFirst({
    where: {
      id: publicationSlotId,
      isActive: true,
      ...(exactSlot && { kind: 'CONTENT' }),
      schedule: {
        workspaceId,
        channelAssignments: {
          some: {
            ...(exactSlot && { workspaceId }),
            channelId,
            OR: [
              { selectionMode: 'FULL' },
              {
                selectionMode: 'SUBSET',
                selectedSlots: { some: { slotId: publicationSlotId } },
              },
            ],
          },
        },
      },
    },
    select: {
      kind: true,
      time: true,
      schedule: { select: { workspace: { select: { timezone: true } } } },
    },
  });
  const timezone = slot?.schedule.workspace.timezone || 'UTC';
  if (
    !slot ||
    (exactSlot
      ? !matchesOccurrence(scheduledAt, slot.time, timezone) ||
        !matchesOccurrence(scheduledAt, slot.time, 'Europe/Kyiv')
      : publicationScheduleTimeAtInstant(scheduledAt, timezone) !== slot.time)
  ) {
    throw telegramPostsBadRequest(
      'TELEGRAM_PUBLICATION_SLOT_INVALID',
      'Publication slot is not assigned to this channel or does not match the scheduled time',
    );
  }
  await assertManagedPostPublicationSlotVacant(
    db,
    {
      workspaceId,
      channelId,
      scheduledAt,
      postId,
    },
    exactSlot,
    slot.kind === 'CONTENT',
  );
  return slot.kind;
}

async function organicPostIds(
  db: Prisma.TransactionClient,
  scope: { workspaceId: string; telegramChannelId: string },
  ids: string[],
) {
  const organic = await db.telegramManagedPost.findMany({
    where: {
      ...organicManagedPostWhere(scope),
      botAdLink: { is: null },
      id: { in: ids },
    },
    select: { id: true },
  });
  return new Set(organic.map(({ id }) => id));
}

async function assertManagedPostPublicationSlotVacant(
  db: Prisma.TransactionClient,
  {
    workspaceId,
    channelId,
    scheduledAt,
    postId,
  }: Omit<Occurrence, 'publicationSlotId' | 'exactSlot'>,
  matchOccurrenceSecond = false,
  contentSlot = false,
) {
  const occurrenceSecond = {
    gte: scheduledAt,
    lt: new Date(+scheduledAt + 1000),
  };
  const where = {
    workspaceId,
    telegramChannelId: channelId,
    id: { not: postId },
    AND: [publicationSlotHolderWhere],
    ...(matchOccurrenceSecond
      ? {
          OR: [
            { scheduledAt: occurrenceSecond },
            { scheduledAt: null, publishedAt: occurrenceSecond },
            { scheduleTargetAt: occurrenceSecond },
          ],
        }
      : { scheduledAt }),
  };
  const select = { id: true, title: true, status: true };
  let occupied: Prisma.TelegramManagedPostGetPayload<{
    select: typeof select;
  }> | null = await db.telegramManagedPost.findFirst({ where, select });
  if (contentSlot && occupied?.status === 'FAILED') {
    // As in the claim: a waiting content post never refuses an ad or VP here.
    const holders = await db.telegramManagedPost.findMany({ where, select });
    const organic = await organicPostIds(
      db,
      { workspaceId, telegramChannelId: channelId },
      [postId, ...holders.map(({ id }) => id)],
    );
    if (!organic.has(postId))
      occupied =
        holders.find(
          ({ id, status }) => status !== 'FAILED' || !organic.has(id),
        ) ?? null;
  }
  if (occupied) {
    throw new PublicationSlotOccupiedError(
      `Publication slot is already used by "${occupied.title}"`,
    );
  }
}

/** Every claim of a channel's instant takes this one lock. */
function slotClaimKey(workspaceId: string, channelId: string, second: number) {
  return JSON.stringify(['bot-content-slot', workspaceId, channelId, second]);
}

export async function claimContentPublicationSlot(
  tx: Prisma.TransactionClient,
  occurrence: Occurrence,
) {
  const { workspaceId, channelId, postId, scheduledAt, exactSlot } = occurrence;
  const second = Math.floor(+scheduledAt / 1000) * 1000;
  const key = slotClaimKey(workspaceId, channelId, second);
  // Both transports share this transaction lock. Native scheduling
  // commits its existing admission row before sending to Telegram.
  const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
    SELECT pg_try_advisory_xact_lock(hashtextextended(${key}, 0)) AS locked
  `;
  if (
    !lock?.locked ||
    (await tx.telegramManagedPostScheduleAdmission.findFirst({
      where: {
        workspaceId,
        channelId,
        scheduledAt: new Date(second),
        postId: { not: postId },
      },
      select: { postId: true },
    }))
  ) {
    throw new PublicationSlotOccupiedError(
      'A schedule request is already in progress for this publication slot',
    );
  }
  if (exactSlot) {
    if (+scheduledAt <= Date.now()) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_SCHEDULE_IN_PAST',
        'Schedule date must be in the future',
      );
    }
    await assertManagedPostPublicationSlot(tx, occurrence);
  } else {
    await assertManagedPostPublicationSlotVacant(
      tx,
      {
        ...occurrence,
        scheduledAt: new Date(second),
      },
      true,
    );
  }
}

/**
 * An advertising or VP post is refused only for what the early check refuses, a
 * post at this exact instant (a content post never counts in a content slot),
 * or for another slot request still in flight. It waits for a concurrent claim
 * instead of being refused by its lock.
 */
export async function claimProtectedPublicationSlot(
  tx: Prisma.TransactionClient,
  { workspaceId, channelId, postId, scheduledAt }: Occurrence,
  contentSlot: boolean,
) {
  const second = Math.floor(+scheduledAt / 1000) * 1000;
  const key = slotClaimKey(workspaceId, channelId, second);
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  if (
    await tx.telegramManagedPostScheduleAdmission.findFirst({
      where: {
        workspaceId,
        channelId,
        scheduledAt: new Date(second),
        postId: { not: postId },
        publicationSlotId: { not: null },
      },
      select: { postId: true },
    })
  ) {
    throw new PublicationSlotOccupiedError(
      'A schedule request is already in progress for this publication slot',
    );
  }
  const scope = { workspaceId, telegramChannelId: channelId };
  let occupants = await tx.telegramManagedPost.findMany({
    where: {
      ...scope,
      id: { not: postId },
      AND: [publicationSlotHolderWhere],
      scheduledAt,
    },
    select: { id: true, title: true },
  });
  if (contentSlot && occupants.length) {
    const organic = await organicPostIds(
      tx,
      scope,
      occupants.map((post) => post.id),
    );
    occupants = occupants.filter((post) => !organic.has(post.id));
  }
  if (occupants.length) {
    throw new PublicationSlotOccupiedError(
      `Publication slot is already used by "${occupants[0].title}"`,
    );
  }
}
