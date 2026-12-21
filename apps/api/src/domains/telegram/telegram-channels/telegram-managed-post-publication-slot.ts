import type { Prisma } from '@prisma/client';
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
  await assertManagedPostPublicationSlotVacant(db, {
    workspaceId,
    channelId,
    scheduledAt,
    postId,
    exactSlot,
  });
}

async function assertManagedPostPublicationSlotVacant(
  db: Prisma.TransactionClient,
  {
    workspaceId,
    channelId,
    scheduledAt,
    postId,
    exactSlot,
  }: Omit<Occurrence, 'publicationSlotId'>,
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
      ...(exactSlot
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
    throw telegramPostsBadRequest(
      'TELEGRAM_PUBLICATION_SLOT_OCCUPIED',
      `Publication slot is already used by "${occupied.title}"`,
    );
  }
}

export async function claimBotPublicationSlot(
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
  // Exact requests and Bot-only Autopilot share a channel occurrence.
  // This lock is only taken during local schedule admission.
  const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
    SELECT pg_try_advisory_xact_lock(hashtextextended(${key}, 0)) AS locked
  `;
  if (
    !lock?.locked ||
    (exactSlot &&
      (await tx.telegramManagedPostScheduleAdmission.findFirst({
        where: {
          workspaceId,
          channelId,
          scheduledAt: new Date(second),
          postId: { not: postId },
        },
        select: { postId: true },
      })))
  ) {
    throw telegramPostsBadRequest(
      'TELEGRAM_PUBLICATION_SLOT_OCCUPIED',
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
    await assertManagedPostPublicationSlotVacant(tx, occurrence);
  }
}
