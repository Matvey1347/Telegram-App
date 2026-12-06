import { ConflictException } from '@nestjs/common';
import { managedPostPublisherInclude } from './managed-post-publisher-read-model';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  Prisma,
  TelegramManagedPostStatus,
  TelegramManagedPostRemoteStatus,
  type TelegramSourceType,
  type TelegramManagedPost,
} from '@prisma/client';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import { normalizeTelegramPostButtonRows } from '@api/telegram/shared/markup/telegram-inline-keyboard';
import { managedPostSendPayloadHash } from './telegram-managed-post-send-journal.service';
import { telegramPostsBadRequest } from './telegram-posts.errors';

const contentFields = {
  text: true,
  imageUrls: true,
  mediaItems: true,
  buttonRows: true,
} as const satisfies Prisma.TelegramManagedPostSelect;

type Content = Pick<TelegramManagedPost, keyof typeof contentFields>;
type Schedule = Content &
  Pick<
    TelegramManagedPost,
    'id' | 'workspaceId' | 'telegramChannelId' | 'updatedAt' | 'status'
  >;

class ManagedPostScheduleAdmissionError extends Error {}
class ManagedPostScheduleSnapshotChanged extends ManagedPostScheduleAdmissionError {}
class ManagedPostScheduleAdmissionPending extends ManagedPostScheduleAdmissionError {}

export class LocalManagedPostScheduleConflict extends ConflictException {}

export type LocalManagedPostScheduleCheckpoint = (
  tx: Prisma.TransactionClient,
) => Promise<void>;

const changedScheduleMessage =
  'The post changed during scheduling. Refresh it before retrying.';

export function managedPostScheduleAdmissionHttpError(
  error: unknown,
  preflight = false,
) {
  if (error instanceof ManagedPostScheduleAdmissionError)
    return telegramPostsBadRequest(
      'TELEGRAM_POST_PUBLISH_FAILED',
      error.message,
    );
  if (
    preflight &&
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2025'
  )
    return telegramPostsBadRequest(
      'TELEGRAM_POST_PUBLISH_FAILED',
      changedScheduleMessage,
    );
  return null;
}

function contentHash(post: Content) {
  return managedPostSendPayloadHash({
    text: (post.text ?? '').trim().normalize('NFC'),
    media: normalizeTelegramPostMediaItems(post.mediaItems, post.imageUrls).map(
      ({ kind, url }) => ({ kind, url }),
    ),
    buttons: normalizeTelegramPostButtonRows(post.buttonRows),
  });
}

/** The unique insert serializes equal requests until the winning schedule is projected. */
export async function admitManagedPostSchedule(
  tx: Prisma.TransactionClient,
  post: Schedule,
  scheduleAt: Date,
) {
  const second = Math.floor(scheduleAt.getTime() / 1_000) * 1_000;
  const scheduledAt = new Date(second);
  const payloadHash = contentHash(post);
  try {
    await tx.telegramManagedPostScheduleAdmission.create({
      data: {
        postId: post.id,
        workspaceId: post.workspaceId,
        channelId: post.telegramChannelId,
        scheduledAt,
        payloadHash,
      },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      throw new ManagedPostScheduleAdmissionPending(
        'An identical schedule request is in progress or needs reconciliation.',
      );
    throw error;
  }

  const current = await tx.telegramManagedPost.findUnique({
    where: {
      id: post.id,
      workspaceId: post.workspaceId,
      telegramChannelId: post.telegramChannelId,
      updatedAt: post.updatedAt,
      status: post.status,
    },
    select: { id: true },
  });
  if (!current)
    throw new ManagedPostScheduleSnapshotChanged(changedScheduleMessage);

  const scheduled = await tx.telegramManagedPost.findMany({
    where: {
      id: { not: post.id },
      workspaceId: post.workspaceId,
      telegramChannelId: post.telegramChannelId,
      scheduledAt: { gte: scheduledAt, lt: new Date(second + 1_000) },
      status: { in: ['SCHEDULED', 'PUBLISHING'] },
    },
    select: contentFields,
  });
  if (scheduled.some((candidate) => contentHash(candidate) === payloadHash))
    throw new ManagedPostScheduleAdmissionError(
      'An identical post is already scheduled for this channel and time.',
    );
}

export async function releaseManagedPostSchedule(
  tx: Prisma.TransactionClient,
  postId: string,
) {
  await tx.telegramManagedPostScheduleAdmission.deleteMany({
    where: { postId },
  });
}

export async function persistLocalManagedPostSchedule(
  prisma: PrismaService,
  post: Schedule,
  scheduleAt: Date,
  source: { sourceId: string; sourceType: TelegramSourceType },
  checkpoint?: LocalManagedPostScheduleCheckpoint,
) {
  return prisma
    .$transaction(async (tx) => {
      if (checkpoint && post.status === TelegramManagedPostStatus.PUBLISHING) {
        throw new LocalManagedPostScheduleConflict(
          'The post is being delivered. Reconcile its publication before scheduling.',
        );
      }
      await admitManagedPostSchedule(tx, post, scheduleAt);
      await checkpoint?.(tx);
      const updated = await tx.telegramManagedPost.update({
        where: {
          id: post.id,
          workspaceId: post.workspaceId,
          telegramChannelId: post.telegramChannelId,
          status: post.status,
          updatedAt: post.updatedAt,
          ...(checkpoint && {
            deliveryClaimOwner: null,
            deliveryClaimExpiresAt: null,
            telegramMessageIds: { isEmpty: true },
            telegramScheduledMessageIds: { isEmpty: true },
            sendOperations: { none: { status: { in: ['STARTED', 'UNKNOWN', 'ACKED'] } } },
          }),
        },
        data: {
          status: TelegramManagedPostStatus.SCHEDULED,
          scheduleMode: 'LOCAL',
          scheduledAt: scheduleAt,
          publishedAt: null,
          telegramRemoteStatus: TelegramManagedPostRemoteStatus.NONE,
          telegramScheduledMessageIds: [],
          telegramMessageIds: [],
          telegramMessageUrls: [],
          sourceType: source.sourceType,
          sourceId: source.sourceId,
          lastError: null,
          lastTelegramSyncedAt: new Date(),
          lastTelegramSyncNote:
            'Scheduled locally for Bot API delivery; no Telegram scheduled message exists yet.',
        },
        include: managedPostPublisherInclude,
      });
      await releaseManagedPostSchedule(tx, post.id);
      return updated;
    })
    .catch((error: unknown) => {
      if (checkpoint && error instanceof ManagedPostScheduleAdmissionPending) {
        throw new LocalManagedPostScheduleConflict(error.message);
      }
      if (
        checkpoint &&
        (error instanceof ManagedPostScheduleSnapshotChanged ||
          (error instanceof Prisma.PrismaClientKnownRequestError &&
            (error.code === 'P2025' || error.code === 'P2034')))
      ) {
        throw new LocalManagedPostScheduleConflict(changedScheduleMessage);
      }
      throw managedPostScheduleAdmissionHttpError(error, true) ?? error;
    });
}
