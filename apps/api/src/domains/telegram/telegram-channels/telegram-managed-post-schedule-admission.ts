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
import { editorialDraftWhere } from './telegram-managed-draft-editorial';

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

type AdmissionCode =
  | 'TELEGRAM_POST_SCHEDULE_DUPLICATE'
  | 'TELEGRAM_POST_SCHEDULE_IN_PROGRESS'
  | 'TELEGRAM_POST_CHANGED_DURING_SCHEDULING';

/** Each refusal has its own code so the user is told the true reason. */
class ManagedPostScheduleAdmissionError extends Error {
  constructor(
    readonly code: AdmissionCode,
    message: string,
  ) {
    super(message);
  }
}

const changedScheduleMessage =
  'The post changed during scheduling. Refresh it before retrying.';

export function managedPostScheduleAdmissionHttpError(
  error: unknown,
  preflight = false,
) {
  if (error instanceof ManagedPostScheduleAdmissionError)
    return telegramPostsBadRequest(error.code, error.message);
  if (
    preflight &&
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2025'
  )
    return telegramPostsBadRequest(
      'TELEGRAM_POST_CHANGED_DURING_SCHEDULING',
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
      throw new ManagedPostScheduleAdmissionError(
        'TELEGRAM_POST_SCHEDULE_IN_PROGRESS',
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
    throw new ManagedPostScheduleAdmissionError(
      'TELEGRAM_POST_CHANGED_DURING_SCHEDULING',
      changedScheduleMessage,
    );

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
      'TELEGRAM_POST_SCHEDULE_DUPLICATE',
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

export type AutopilotBotSchedule = {
  publicationSlotId?: string;
  expectedUpdatedAt?: Date;
};

export async function persistLocalManagedPostSchedule(
  prisma: PrismaService,
  post: Schedule &
    Pick<TelegramManagedPost, 'scheduleMode' | 'botOnlySchedule'>,
  scheduleAt: Date,
  source: { sourceId: string; sourceType: TelegramSourceType },
  autopilotBotSchedule?: AutopilotBotSchedule,
) {
  return prisma
    .$transaction(async (tx) => {
      const expectedUpdatedAt = autopilotBotSchedule?.expectedUpdatedAt ?? post.updatedAt;
      if (+expectedUpdatedAt !== +post.updatedAt)
        throw new ManagedPostScheduleAdmissionError(
          'TELEGRAM_POST_CHANGED_DURING_SCHEDULING', changedScheduleMessage,
        );
      await admitManagedPostSchedule(tx, post, scheduleAt);
      const updated = await tx.telegramManagedPost.update({
        where: {
          ...(autopilotBotSchedule && {
            ...editorialDraftWhere({
              workspaceId: post.workspaceId,
              telegramChannelId: post.telegramChannelId,
            }),
            updatedAt: expectedUpdatedAt,
            deliveryClaimOwner: null,
          }),
          id: post.id,
        },
        data: {
          status: TelegramManagedPostStatus.SCHEDULED,
          scheduleMode: 'LOCAL',
          botOnlySchedule:
            Boolean(autopilotBotSchedule) ||
            (post.scheduleMode === 'LOCAL' && post.botOnlySchedule),
          scheduledAt: scheduleAt,
          publishedAt: null,
          telegramRemoteStatus: TelegramManagedPostRemoteStatus.NONE,
          telegramScheduledMessageIds: [],
          telegramMessageIds: [],
          telegramMessageUrls: [],
          sourceType: source.sourceType,
          sourceId: source.sourceId,
          ...(autopilotBotSchedule && {
            publicationSlotId: autopilotBotSchedule.publicationSlotId ?? null,
          }),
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
      throw (
        managedPostScheduleAdmissionHttpError(
          error,
          Boolean(autopilotBotSchedule),
        ) ?? error
      );
    });
}
