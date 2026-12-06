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
import { TelegramPublicationScheduleElapsed } from '@api/telegram/shared/mtproto/telegram-publication-deadline';
import { managedPostSendPayloadHash } from './telegram-managed-post-send-journal.service';
import { rescheduleContext } from './telegram-managed-post-rescheduler.remote';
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
type ScheduleSource = { sourceId: string; sourceType: TelegramSourceType };

class ManagedPostScheduleAdmissionError extends Error {}
class ManagedPostScheduleSnapshotChanged extends ManagedPostScheduleAdmissionError {}
class ManagedPostScheduleAdmissionPending extends ManagedPostScheduleAdmissionError {}

export class ManagedPostScheduleCheckpointConflict extends ConflictException {}
export class ManagedPostNativeScheduleWindowElapsed extends ManagedPostScheduleCheckpointConflict {
  constructor(readonly retryWithLocalSource = false) {
    super('The original Telegram schedule time has passed.');
  }
}

export type ManagedPostScheduleCheckpoints = {
  beforeLocalPersist?: (tx: Prisma.TransactionClient) => Promise<void>;
  beforeNativeDispatch?: (tx: Prisma.TransactionClient) => Promise<void>;
  allowOverdueLocal?: boolean;
};

const changedScheduleMessage =
  'The post changed during scheduling. Refresh it before retrying.';

const noDeliveryEvidence = {
  deliveryClaimOwner: null,
  deliveryClaimExpiresAt: null,
  telegramMessageIds: { isEmpty: true },
  telegramScheduledMessageIds: { isEmpty: true },
  sendOperations: { none: { status: { in: ['STARTED', 'UNKNOWN', 'ACKED'] } } },
} satisfies Prisma.TelegramManagedPostWhereInput;

function nativeScheduleCheckpointWhere(
  postId: string,
): Prisma.TelegramManagedPostWhereInput {
  const replacement = rescheduleContext.getStore();
  if (
    replacement?.replacementFor === postId ||
    replacement?.confirmedMissingScheduleFor === postId
  ) {
    return {
      status: 'SCHEDULED',
      deliveryClaimOwner: replacement.owner,
      deliveryClaimExpiresAt: { gt: new Date() },
    };
  }
  // A LOCAL schedule remains owned by the due-delivery lane even before its claim.
  return {
    ...noDeliveryEvidence,
    status: { not: 'PUBLISHING' },
    AND: [
      { OR: [{ scheduleMode: null }, { scheduleMode: { not: 'LOCAL' } }] },
      {
        OR: [
          { nativeRecovery: { is: null } },
          {
            nativeRecovery: {
              is: { status: { notIn: ['STARTED', 'UNKNOWN', 'ACKED'] } },
            },
          },
        ],
      },
    ],
  };
}

function managedPostScheduleAdmissionHttpError(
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
  beforeNativeDispatch?: ManagedPostScheduleCheckpoints['beforeNativeDispatch'],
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
      ...(beforeNativeDispatch && {
        AND: nativeScheduleCheckpointWhere(post.id),
      }),
    },
    select: { id: true },
  });
  if (!current) {
    if (beforeNativeDispatch)
      throw new ManagedPostScheduleCheckpointConflict(
        'The post changed or has pending delivery evidence. Reconcile it before scheduling in Telegram.',
      );
    throw new ManagedPostScheduleSnapshotChanged(changedScheduleMessage);
  }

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
  if (beforeNativeDispatch) await beforeNativeDispatch(tx);
}

export function managedPostScheduleAdmission(
  prisma: PrismaService,
  checkpoints?: ManagedPostScheduleCheckpoints,
) {
  let nativeHeld = false;
  let nativeConflict: ManagedPostScheduleCheckpointConflict | undefined;
  return {
    httpError(error: unknown, scheduled: boolean) {
      if (
        checkpoints?.allowOverdueLocal &&
        !nativeHeld &&
        error instanceof TelegramPublicationScheduleElapsed
      )
        return new ManagedPostNativeScheduleWindowElapsed(true);
      return managedPostScheduleAdmissionHttpError(
        error,
        scheduled && !nativeHeld,
      );
    },
    isOverdueLocalAllowed: (scheduleAt?: Date) =>
      Boolean(
        checkpoints?.allowOverdueLocal &&
        scheduleAt &&
        scheduleAt <= new Date(),
      ),
    assertScheduleTime(
      scheduleAt: Date | undefined,
      sourceType: TelegramSourceType,
    ) {
      if (
        checkpoints?.allowOverdueLocal &&
        scheduleAt &&
        sourceType === 'MTPROTO' &&
        scheduleAt <= new Date()
      )
        throw new ManagedPostNativeScheduleWindowElapsed();
    },
    get nativeHeld() {
      return nativeHeld;
    },
    get nativeConflict() {
      return nativeConflict;
    },
    persistLocal: (post: Schedule, scheduleAt: Date, source: ScheduleSource) =>
      persistLocalManagedPostSchedule(
        prisma,
        post,
        scheduleAt,
        source,
        checkpoints?.beforeLocalPersist,
      ),
    async admitNative(post: Schedule, scheduleAt: Date) {
      try {
        await prisma.$transaction((tx) =>
          admitManagedPostSchedule(
            tx,
            post,
            scheduleAt,
            checkpoints?.beforeNativeDispatch,
          ),
        );
        nativeHeld = true;
      } catch (error) {
        // A transport close failure can hide the error that stopped admission.
        if (error instanceof ManagedPostScheduleCheckpointConflict)
          nativeConflict = error;
        throw error;
      }
    },
  };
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
  source: ScheduleSource,
  checkpoint?: ManagedPostScheduleCheckpoints['beforeLocalPersist'],
) {
  return prisma
    .$transaction(async (tx) => {
      if (checkpoint && post.status === TelegramManagedPostStatus.PUBLISHING) {
        throw new ManagedPostScheduleCheckpointConflict(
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
          ...(checkpoint && noDeliveryEvidence),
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
        throw new ManagedPostScheduleCheckpointConflict(error.message);
      }
      if (
        checkpoint &&
        (error instanceof ManagedPostScheduleSnapshotChanged ||
          (error instanceof Prisma.PrismaClientKnownRequestError &&
            (error.code === 'P2025' || error.code === 'P2034')))
      ) {
        throw new ManagedPostScheduleCheckpointConflict(changedScheduleMessage);
      }
      throw managedPostScheduleAdmissionHttpError(error, true) ?? error;
    });
}
