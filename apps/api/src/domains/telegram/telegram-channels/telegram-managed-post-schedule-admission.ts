import { noScheduleIntent } from './managed-post-schedule-intent-reset';
import { managedPostPublisherInclude } from './managed-post-publisher-read-model';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  Prisma,
  type TelegramPublicationSlotKind,
  TelegramManagedPostStatus,
  TelegramManagedPostRemoteStatus,
  type TelegramSourceType,
  type TelegramManagedPost,
} from '@prisma/client';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import { normalizeTelegramPostButtonRows } from '@api/telegram/shared/markup/telegram-inline-keyboard';
import { managedPostSendPayloadHash } from './telegram-managed-post-send-journal.service';
import { telegramPostsBadRequest } from './telegram-posts.errors';
import type { TelegramManagedPostMediaStorageService } from './telegram-managed-post-media-storage.service';
import {
  editorialDraftWhere,
  exactBotScheduleDraftWhere,
  organicManagedPostWhere,
} from './telegram-managed-draft-editorial';

import {
  claimContentPublicationSlot,
  claimProtectedPublicationSlot,
  ScheduleRefusedError,
} from './telegram-managed-post-publication-slot';

export type AutopilotBotSchedule = {
  publicationSlotId?: string;
  expectedUpdatedAt?: Date;
  exactSlot?: boolean;
  /** The scheduled post whose exact time this draft takes over. */
  replaces?: {
    /** Last step before the transaction: takes the old post out of Telegram. */
    cancel(source: { sourceId: string }): Promise<unknown>;
    /** Returns the old post to drafts in the transaction that schedules this one. */
    toDraft(tx: Prisma.TransactionClient): Promise<unknown>;
  };
};

const contentFields = {
  text: true,
  imageUrls: true,
  mediaItems: true,
  buttonRows: true,
} as const satisfies Prisma.TelegramManagedPostSelect;

type Content = Pick<TelegramManagedPost, keyof typeof contentFields> &
  Partial<Pick<TelegramManagedPost, 'richSchedulePhotoIdentity'>>;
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
  // A post changed by someone else is a refusal: nothing marks it FAILED.
  const changed = (message: string) =>
    new ScheduleRefusedError({
      code: 'TELEGRAM_POST_CHANGED_DURING_SCHEDULING',
      message,
    });
  if (error instanceof ManagedPostScheduleAdmissionError)
    return error.code === 'TELEGRAM_POST_CHANGED_DURING_SCHEDULING'
      ? changed(error.message)
      : telegramPostsBadRequest(error.code, error.message);
  if (
    preflight &&
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2025'
  )
    return changed(changedScheduleMessage);
  return null;
}

function schedulingMedia(post: Content) {
  const media = normalizeTelegramPostMediaItems(
    post.mediaItems,
    post.imageUrls,
  ).map(({ kind, url }) => ({ kind, url }));
  const identity = post.richSchedulePhotoIdentity;
  if (
    identity &&
    typeof identity === 'object' &&
    !Array.isArray(identity) &&
    media.length === 1 &&
    media[0].kind === 'PHOTO' &&
    media[0].url === identity.preparedUrl &&
    typeof identity.originalUrl === 'string'
  )
    media[0].url = identity.originalUrl;
  return media;
}

function contentHash(post: Content, media = schedulingMedia(post)) {
  return managedPostSendPayloadHash({
    text: (post.text ?? '').trim().normalize('NFC'),
    media,
    buttons: normalizeTelegramPostButtonRows(post.buttonRows),
  });
}

function storedContentHash(post: Content) {
  return contentHash({ ...post, richSchedulePhotoIdentity: null });
}

function contentHashes(post: Content) {
  return [...new Set([contentHash(post), storedContentHash(post)])];
}

function organicScheduleAdmissionWhere(
  post: Pick<Schedule, 'id' | 'workspaceId' | 'telegramChannelId'>,
): Prisma.TelegramManagedPostWhereUniqueInput {
  return {
    ...organicManagedPostWhere({
      workspaceId: post.workspaceId,
      telegramChannelId: post.telegramChannelId,
    }),
    id: post.id,
    botAdLink: { is: null },
  };
}

function captionHash(post: Content) {
  return contentHash({ ...post, mediaItems: [], imageUrls: [] });
}

const DUPLICATE_MESSAGE =
  'An identical post is already scheduled for this channel and time.';
const duplicate = () =>
  new ManagedPostScheduleAdmissionError(
    'TELEGRAM_POST_SCHEDULE_DUPLICATE',
    DUPLICATE_MESSAGE,
  );

/** Posts that will go out in the channel within the second of `scheduledAt`. */
function sameSecondWhere(
  post: Pick<Schedule, 'workspaceId' | 'telegramChannelId'>,
  scheduledAt: Date,
  id: Prisma.StringFilter,
) {
  return {
    id,
    workspaceId: post.workspaceId,
    telegramChannelId: post.telegramChannelId,
    scheduledAt: { gte: scheduledAt, lt: new Date(+scheduledAt + 1_000) },
    OR: [
      { status: { in: ['SCHEDULED', 'PUBLISHING'] } },
      // A pending retry will still publish this post.
      { status: 'FAILED', deliveryNextAttemptAt: { not: null } },
    ],
  } satisfies Prisma.TelegramManagedPostWhereInput;
}

/**
 * What the admission below refuses for equal content, asked before the post
 * exists. It reserves nothing: the admission still decides.
 */
export async function assertNoIdenticalSchedule(
  db: Prisma.TransactionClient,
  post: Content & Pick<Schedule, 'workspaceId' | 'telegramChannelId'>,
  scheduleAt: Date,
  replacedPostIds: string[],
) {
  const scheduledAt = new Date(Math.floor(+scheduleAt / 1_000) * 1_000);
  const payloadHash = storedContentHash(post);
  const scheduled = await db.telegramManagedPost.findMany({
    where: sameSecondWhere(post, scheduledAt, { notIn: replacedPostIds }),
    select: contentFields,
  });
  if (scheduled.some((item) => storedContentHash(item) === payloadHash))
    throw telegramPostsBadRequest(
      'TELEGRAM_POST_SCHEDULE_DUPLICATE',
      DUPLICATE_MESSAGE,
    );
  const admitted = await db.telegramManagedPostScheduleAdmission.findFirst({
    where: {
      workspaceId: post.workspaceId,
      channelId: post.telegramChannelId,
      scheduledAt,
      payloadHash,
      postId: { notIn: replacedPostIds },
    },
    select: { postId: true },
  });
  if (admitted)
    throw telegramPostsBadRequest(
      'TELEGRAM_POST_SCHEDULE_IN_PROGRESS',
      'An identical schedule request is in progress or needs reconciliation.',
    );
}

/** The unique insert serializes equal requests until the winning schedule is projected. */
export async function admitManagedPostSchedule(
  tx: Prisma.TransactionClient,
  post: Schedule,
  scheduleAt: Date,
  preparedUrl?: string,
  senderId?: string,
  publicationSlotId?: string | null,
) {
  const second = Math.floor(scheduleAt.getTime() / 1_000) * 1_000;
  const scheduledAt = new Date(second);
  const media = schedulingMedia(post);
  const storedHash = storedContentHash(post);
  let payloadHashes = contentHashes(post);
  if (preparedUrl) {
    const preparedHash = contentHash(post, [
      { kind: 'PHOTO', url: preparedUrl },
    ]);
    if (!payloadHashes.includes(preparedHash)) payloadHashes.push(preparedHash);
  }
  const organic = () =>
    tx.telegramManagedPost.findUnique({
      where: organicScheduleAdmissionWhere(post),
      select: { id: true },
    });
  const sharesAliases = payloadHashes.length > 1 && Boolean(await organic());
  if (!sharesAliases) payloadHashes = [storedHash];
  const [payloadHash] = payloadHashes;
  if (media.length === 1 && media[0].kind === 'PHOTO') {
    // Serialize either photo URL through the local projection, including
    // an ordinary native admission that retains its reservation during send.
    for (const hash of [...payloadHashes].sort()) {
      const key = JSON.stringify([
        post.workspaceId,
        post.telegramChannelId,
        second,
        hash,
      ]);
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    }
    if (
      payloadHashes.length > 1 &&
      (await tx.telegramManagedPostScheduleAdmission.findFirst({
        where: {
          workspaceId: post.workspaceId,
          channelId: post.telegramChannelId,
          scheduledAt,
          payloadHash: { in: payloadHashes },
        },
        select: { postId: true },
      }))
    )
      throw new ManagedPostScheduleAdmissionError(
        'TELEGRAM_POST_SCHEDULE_IN_PROGRESS',
        'An identical schedule request is in progress or needs reconciliation.',
      );
  }
  try {
    await tx.telegramManagedPostScheduleAdmission.create({
      data: {
        postId: post.id,
        workspaceId: post.workspaceId,
        channelId: post.telegramChannelId,
        scheduledAt,
        payloadHash,
        sourceId: senderId,
        ...(publicationSlotId && { publicationSlotId }),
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
    where: sameSecondWhere(post, scheduledAt, { not: post.id }),
    select: {
      ...contentFields,
      richSchedulePhotoIdentity: true,
      botOnlySchedule: true,
      scheduleMode: true,
      publishMode: true,
      sourceType: true,
    },
  });
  if (
    scheduled.some((candidate) => storedContentHash(candidate) === storedHash)
  )
    throw duplicate();

  // #1384 retained the prepared URL only. An edit could also replace the photo
  // during conversion, so its pre-edit revision cannot prove the original URL.
  if (media.length !== 1 || media[0].kind !== 'PHOTO') return;
  const aliasesMatch = scheduled.some((candidate) =>
    contentHashes(candidate).some((hash) => payloadHashes.includes(hash)),
  );
  if (aliasesMatch) {
    if (sharesAliases || (await organic())) throw duplicate();
    return;
  }
  const caption = captionHash(post);
  const ambiguous = scheduled.some((candidate) => {
    if (
      candidate.richSchedulePhotoIdentity ||
      !candidate.botOnlySchedule ||
      candidate.scheduleMode !== 'LOCAL' ||
      candidate.publishMode !== 'RICH_MESSAGE' ||
      candidate.sourceType !== 'BOT' ||
      captionHash(candidate) !== caption
    )
      return false;
    const candidateMedia = schedulingMedia(candidate);
    return candidateMedia.length === 1 && candidateMedia[0].kind === 'PHOTO';
  });
  if (ambiguous && (sharesAliases || (await organic())))
    throw new ManagedPostScheduleAdmissionError(
      'TELEGRAM_POST_SCHEDULE_DUPLICATE',
      'A Rich Message with the same caption and buttons is already scheduled for this channel and time. Its original photo cannot be verified.',
    );
}

export async function reserveOrganicQueuedPhotoEdit(
  tx: Prisma.TransactionClient,
  post: Schedule,
  scheduleAt: Date,
) {
  const media = schedulingMedia(post);
  if (
    media.length !== 1 ||
    media[0].kind !== 'PHOTO' ||
    !(await tx.telegramManagedPost.findUnique({
      where: organicScheduleAdmissionWhere(post),
      select: { id: true },
    }))
  )
    return false;

  await admitManagedPostSchedule(tx, post, scheduleAt);
  return true;
}

export async function releaseManagedPostSchedule(
  tx: Prisma.TransactionClient,
  postId: string,
) {
  await tx.telegramManagedPostScheduleAdmission.deleteMany({
    where: { postId },
  });
}

/** What a manual schedule request stores, and only once scheduling succeeds. */
export type ManualScheduleCommit = {
  publicationSlotId: string | null;
  slotKind?: TelegramPublicationSlotKind;
  /** The `updatedAt` of the draft a person looked at; its instant must be free. */
  reviewedUpdatedAt?: Date;
};

async function claimRequestedSlot(
  tx: Prisma.TransactionClient,
  post: Schedule,
  scheduledAt: Date,
  manualSchedule?: ManualScheduleCommit,
) {
  // Bulk moves and repair callers can carry a historical slot assignment.
  if (!manualSchedule?.publicationSlotId && !manualSchedule?.reviewedUpdatedAt)
    return;
  const occurrence = {
    workspaceId: post.workspaceId,
    channelId: post.telegramChannelId,
    postId: post.id,
    publicationSlotId: manualSchedule.publicationSlotId ?? '',
    scheduledAt,
  };
  const organic = await tx.telegramManagedPost.findUnique({
    where: organicScheduleAdmissionWhere(post),
    select: { id: true },
  });
  if (organic) await claimContentPublicationSlot(tx, occurrence);
  else
    await claimProtectedPublicationSlot(
      tx,
      occurrence,
      manualSchedule.slotKind === 'CONTENT',
    );
}

/**
 * Runs in the transaction that stores a successful schedule: a refused request
 * keeps the previous slot and the journal, including a 429 pause.
 */
export async function commitManualSchedule(
  tx: Prisma.TransactionClient,
  post: Pick<Schedule, 'id' | 'workspaceId' | 'telegramChannelId'>,
  manualSchedule?: ManualScheduleCommit,
) {
  if (!manualSchedule) return {};
  await deleteRejectedSendOperations(tx, post);
  return { publicationSlotId: manualSchedule.publicationSlotId };
}

/** Only definite rejections; accepted and uncertain sends stay protected. */
export function deleteRejectedSendOperations(
  db: Prisma.TransactionClient,
  post: Pick<Schedule, 'id' | 'workspaceId' | 'telegramChannelId'>,
) {
  return db.telegramManagedPostSendOperation.deleteMany({
    where: {
      postId: post.id,
      workspaceId: post.workspaceId,
      channelId: post.telegramChannelId,
      status: { in: ['BLOCKED', 'SENDER_REFUSED', 'REJECTED'] },
    },
  });
}

export async function admitNativeManagedPostSchedule(
  tx: Prisma.TransactionClient,
  post: Schedule,
  scheduledAt: Date,
  manualSchedule?: ManualScheduleCommit,
  senderId?: string,
) {
  await claimRequestedSlot(tx, post, scheduledAt, manualSchedule);
  await admitManagedPostSchedule(
    tx,
    post,
    scheduledAt,
    undefined,
    senderId,
    manualSchedule?.publicationSlotId,
  );
}

export async function persistLocalManagedPostSchedule(
  prisma: PrismaService,
  post: Schedule &
    Pick<TelegramManagedPost, 'scheduleMode' | 'botOnlySchedule'>,
  scheduleAt: Date,
  source: { sourceId: string; sourceType: TelegramSourceType },
  autopilotBotSchedule?: AutopilotBotSchedule,
  richPhoto?: Awaited<
    ReturnType<TelegramManagedPostMediaStorageService['prepareRichPhoto']>
  >,
  recordRevision?: (tx: Prisma.TransactionClient) => Promise<unknown>,
  manualSchedule?: ManualScheduleCommit,
) {
  await autopilotBotSchedule?.replaces?.cancel(source);
  return prisma
    .$transaction(async (tx) => {
      await autopilotBotSchedule?.replaces?.toDraft(tx);
      if (
        autopilotBotSchedule?.publicationSlotId ||
        autopilotBotSchedule?.replaces
      ) {
        await claimContentPublicationSlot(tx, {
          workspaceId: post.workspaceId,
          channelId: post.telegramChannelId,
          postId: post.id,
          scheduledAt: scheduleAt,
          publicationSlotId: autopilotBotSchedule.publicationSlotId ?? '',
          exactSlot: autopilotBotSchedule.exactSlot,
        });
      } else if (!autopilotBotSchedule) {
        await claimRequestedSlot(tx, post, scheduleAt, manualSchedule);
      }
      await admitManagedPostSchedule(
        tx,
        post,
        scheduleAt,
        richPhoto?.mediaItems[0].url,
      );
      const richData = richPhoto && {
        ...richPhoto,
        publishMode: 'RICH_MESSAGE',
        richSchedulePhotoIdentity: {
          originalUrl: schedulingMedia(post)[0].url,
          preparedUrl: richPhoto.mediaItems[0].url,
        },
      };
      const updated = await tx.telegramManagedPost.update({
        where: {
          ...(autopilotBotSchedule && {
            ...editorialDraftWhere({
              workspaceId: post.workspaceId,
              telegramChannelId: post.telegramChannelId,
            }),
            ...(richPhoto && { botAdLink: { is: null } }),
            ...(autopilotBotSchedule.exactSlot && exactBotScheduleDraftWhere()),
            updatedAt: autopilotBotSchedule.expectedUpdatedAt ?? post.updatedAt,
            deliveryClaimOwner: null,
          }),
          // Placed from a preview: an edit since the read refuses the write.
          ...(manualSchedule?.reviewedUpdatedAt && {
            updatedAt: post.updatedAt,
            status: TelegramManagedPostStatus.DRAFT,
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
          ...noScheduleIntent,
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
          ...richData,
          ...(await commitManualSchedule(tx, post, manualSchedule)),
          lastError: null,
          lastTelegramSyncedAt: new Date(),
          lastTelegramSyncNote:
            'Scheduled locally for Bot API delivery; no Telegram scheduled message exists yet.',
        },
        include: managedPostPublisherInclude,
      });
      await recordRevision?.(tx);
      await releaseManagedPostSchedule(tx, post.id);
      return updated;
    })
    .catch((error: unknown) => {
      throw (
        managedPostScheduleAdmissionHttpError(
          error,
          Boolean(autopilotBotSchedule || manualSchedule?.reviewedUpdatedAt),
        ) ?? error
      );
    });
}
