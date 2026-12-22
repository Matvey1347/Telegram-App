import type { Prisma } from '@prisma/client';
import { StructuredBadRequestException } from '../../../common/http/structured-http-error';
import {
  publicationScheduleLocalDateFormatter,
  publicationScheduleLocalDateParts,
  publicationScheduleOccurrenceAt,
  publicationScheduleTimeAtInstant,
} from './telegram-publication-schedule-times';
import { telegramPostsBadRequest } from './telegram-posts.errors';

type Occurrence = {
  postId: string;
  workspaceId: string;
  channelId: string;
  scheduledAt: Date;
  publicationSlotId: string;
  exactSlot?: boolean;
};

export class PublicationSlotOccupiedError extends StructuredBadRequestException {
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
  );
  return slot.kind;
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
) {
  const occurrenceSecond = {
    gte: scheduledAt,
    lt: new Date(+scheduledAt + 1000),
  };
  const occupied = await db.telegramManagedPost.findFirst({
    where: {
      workspaceId,
      telegramChannelId: channelId,
      id: { not: postId },
      status: { in: ['SCHEDULED', 'PUBLISHING', 'PUBLISHED'] },
      ...(matchOccurrenceSecond
        ? {
            OR: [
              { scheduledAt: occurrenceSecond },
              { scheduledAt: null, publishedAt: occurrenceSecond },
              { scheduleTargetAt: occurrenceSecond },
            ],
          }
        : { scheduledAt }),
    },
    select: { id: true, title: true },
  });
  if (occupied) {
    throw new PublicationSlotOccupiedError(
      `Publication slot is already used by "${occupied.title}"`,
    );
  }
}

export async function claimContentPublicationSlot(
  tx: Prisma.TransactionClient,
  occurrence: Occurrence,
) {
  const { workspaceId, channelId, postId, scheduledAt, exactSlot } = occurrence;
  const second = Math.floor(+scheduledAt / 1000) * 1000;
  const key = JSON.stringify([
    'bot-content-slot',
    workspaceId,
    channelId,
    second,
  ]);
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
