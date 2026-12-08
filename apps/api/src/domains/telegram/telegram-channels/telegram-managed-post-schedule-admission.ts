import type { TelegramNativeScheduleCheckpoint } from '@api/telegram/shared/mtproto/telegram-native-schedule-lineage';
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
import {
  managedPostDeliveryContext,
  assertManagedPostDeliveryActive,
} from './telegram-managed-post-delivery-context';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import {
  lockNativeObservationScope,
  assertNativeAccountCredentialSnapshot,
  type NativeScheduleAccount,
} from './telegram-managed-post-native-observation-lock';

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
  > & Partial<Pick<TelegramManagedPost, 'scheduledAt'>>;
type ScheduleSource = { sourceId: string; sourceType: TelegramSourceType };
async function lockNativeDispatchIdentity(
  tx: Prisma.TransactionClient,
  post: Schedule,
  scheduleAt: Date,
  account: NativeScheduleAccount,
  identity?: { telegramChatId: string; telegramUserId: string },
) {
  if (!identity || !account.updatedAt)
    throw new ManagedPostScheduleCheckpointConflict(
      'The original native credentials cannot be verified.',
    );
  await lockNativeObservationScope(tx, {
    postId: post.id,
    workspaceId: post.workspaceId,
    channelId: post.telegramChannelId,
    sourceId: account.id,
    accountUpdatedAt: account.updatedAt,
    scheduledAt: scheduleAt,
    timing: 'identity-only',
    ...identity,
  });
  await assertNativeAccountCredentialSnapshot(
    tx,
    post.workspaceId,
    account,
  ).catch(() => {
    throw new ManagedPostScheduleCheckpointConflict(
      'The original native credentials have changed.',
    );
  });
}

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
  ordinaryNativeReschedule?: {
    owner: string;
    adPlacementOwner?: import("./telegram-managed-post-rescheduler-repair").AdPlacementRescheduleOwner;
    expectedRevision: Date;
    originalScheduledAt: Date;
    sourceId: string;
    oldMessageIds: string[];
    beforeClaim(tx: Prisma.TransactionClient): Promise<void>;
    assertActive(): Promise<void>;
    signal: AbortSignal;
  };
  beforeLocalPersist?: (tx: Prisma.TransactionClient) => Promise<void>;
  captureNativeScheduleCheckpoint?: boolean;
  beforeNativeDispatch?: (
    tx: Prisma.TransactionClient,
    checkpoint?: TelegramNativeScheduleCheckpoint,
  ) => Promise<void>;
  beforeNativePublicationMutation?: (
    tx: Prisma.TransactionClient,
  ) => Promise<void>;
  afterSchedulePersisted?: (tx: Prisma.TransactionClient) => Promise<void>;
  beforeNativeAckRelease?: (
    tx: Prisma.TransactionClient,
    post: TelegramManagedPost,
  ) => Promise<void>;
  beforeFailurePersist?: (tx: Prisma.TransactionClient) => Promise<void>;
  keepDraftOnFailure?: boolean;
  beforePreparationPersist?: (tx: Prisma.TransactionClient) => Promise<void>;
  allowOverdueLocal?: boolean;
  initialScheduleOnly?: boolean;
};

export function assertManagedPostPublishable(
  post: Pick<TelegramManagedPost, 'status' | 'deliveryClaimOwner'>,
  initialScheduleOnly?: boolean,
) {
  if (initialScheduleOnly && post.status !== TelegramManagedPostStatus.DRAFT)
    throw new ManagedPostScheduleCheckpointConflict(
      'Only the original draft can be scheduled here. Reconcile the existing publication.',
    );
  if (
    post.deliveryClaimOwner?.startsWith('operator:') &&
    managedPostDeliveryContext.getStore()?.owner !== post.deliveryClaimOwner
  )
    throw telegramPostsBadRequest(
      'TELEGRAM_POST_PUBLISH_FAILED',
      'This publication is owned by a production operator operation.',
    );
  if (
    post.status === TelegramManagedPostStatus.PUBLISHED ||
    post.deliveryClaimOwner?.startsWith('native-cancel')
  )
    throw telegramPostsBadRequest(
      'TELEGRAM_POST_PUBLISH_FAILED',
      post.status === TelegramManagedPostStatus.PUBLISHED
        ? 'This post is already published; create a new post for another publication'
        : 'Reconcile the pending Telegram cancellation before publishing.',
    );
}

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

export function managedPostScheduleContentHash(post: Content) {
  return managedPostSendPayloadHash({
    text: (post.text ?? '').trim().normalize('NFC'),
    media: normalizeTelegramPostMediaItems(post.mediaItems, post.imageUrls).map(
      ({ kind, url }) => ({ kind, url }),
    ),
    buttons: normalizeTelegramPostButtonRows(post.buttonRows),
  });
}

async function lockNativeSchedulePost(
  tx: Prisma.TransactionClient,
  post: Schedule,
  scheduleAt: Date,
) {
  try {
    const [locked] = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "TelegramManagedPost"
      WHERE "id" = ${post.id} AND "workspaceId" = ${post.workspaceId}
        AND "telegramChannelId" = ${post.telegramChannelId}
      FOR NO KEY UPDATE NOWAIT
    `;
    if (!locked)
      throw new ManagedPostScheduleSnapshotChanged(changedScheduleMessage);
    const [folder] = await tx.$queryRaw<{ canSchedule: boolean }[]>`
      SELECT (folder."status" IN ('SCHEDULED', 'ACTIVE')
        AND folder."endsAt" > (statement_timestamp() AT TIME ZONE 'UTC')
        AND folder."endsAt" > (${scheduleAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')) AS "canSchedule"
      FROM "MutualPromotionPostDelivery" delivery
      JOIN "MutualPromotionFolderPost" folder_post ON folder_post."id" = delivery."folderPostId"
      JOIN "MutualPromotionFolder" folder ON folder."id" = folder_post."folderId"
      WHERE delivery."managedPostId" = ${post.id} AND folder."workspaceId" = ${post.workspaceId}
      FOR SHARE OF folder NOWAIT
    `;
    if (folder && !folder.canSchedule)
      throw new ManagedPostScheduleCheckpointConflict(
        'Folder promotion can no longer accept a Telegram schedule.',
      );
    return Boolean(folder);
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2010'
    ) {
      const meta = error.meta as
        | {
            code?: string;
            driverAdapterError?: { cause?: { originalCode?: string } };
          }
        | undefined;
      if (
        (meta?.code ?? meta?.driverAdapterError?.cause?.originalCode) ===
        '55P03'
      )
        throw new ManagedPostScheduleCheckpointConflict(changedScheduleMessage);
    }
    throw error;
  }
}

/** The unique insert serializes equal requests until the winning schedule is projected. */
// Telegram publishes immediately when schedule_date is less than ten seconds
// away. Durable placement scheduling must keep the original booked instant.
const placementNativeMinimumLeadMs = 10_000;

export async function admitManagedPostSchedule(
  tx: Prisma.TransactionClient,
  post: Schedule,
  scheduleAt: Date,
  beforeNativeDispatch?: ManagedPostScheduleCheckpoints['beforeNativeDispatch'],
  nativeDispatch = false,
  nativeSourceId?: string,
  nativeIdentity?: { telegramChatId: string; telegramUserId: string },
  allowOverdueLocal = false,
  minimumNativeLeadMs = 0,
) {
  const folderDelivery =
    nativeDispatch && (await lockNativeSchedulePost(tx, post, scheduleAt));
  const second = Math.floor(scheduleAt.getTime() / 1_000) * 1_000;
  const scheduledAt = new Date(second);
  const payloadHash = managedPostScheduleContentHash(post);
  try {
    await tx.telegramManagedPostScheduleAdmission.create({
      data: {
        postId: post.id,
        workspaceId: post.workspaceId,
        channelId: post.telegramChannelId,
        scheduledAt,
        payloadHash,
        nativeSourceId,
        ...(nativeIdentity && {
          nativeTelegramChatId: nativeIdentity.telegramChatId,
          nativeTelegramUserId: nativeIdentity.telegramUserId,
          nativeBookedAt: scheduleAt,
        }),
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
      ...((beforeNativeDispatch || folderDelivery) && {
        AND: nativeScheduleCheckpointWhere(post.id),
      }),
    },
    select: { id: true },
  });
  if (!current) {
    if (beforeNativeDispatch || folderDelivery)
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
  if (
    scheduled.some(
      (candidate) => managedPostScheduleContentHash(candidate) === payloadHash,
    )
  )
    throw new ManagedPostScheduleAdmissionError(
      'An identical post is already scheduled for this channel and time.',
    );
  if (beforeNativeDispatch) await beforeNativeDispatch(tx);
  if (nativeDispatch) {
    // The Telegram RPC truncates milliseconds. Read the database clock last,
    // after the same transaction acquires all required locks and checkpoints.
    const nativeBoundary = new Date(second - minimumNativeLeadMs);
    const [clock] = await tx.$queryRaw<{ future: boolean }[]>`
      SELECT ((${nativeBoundary.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        > clock_timestamp() AT TIME ZONE 'UTC') AS future
    `;
    if (!clock?.future)
      throw new ManagedPostNativeScheduleWindowElapsed(allowOverdueLocal);
  }
}

export function managedPostScheduleAdmission(
  prisma: PrismaService,
  checkpoints?: ManagedPostScheduleCheckpoints,
) {
  let nativeHeld = false;
  let acknowledgedIdentity:
    | {
        nativeTelegramChatId: string | null;
        nativeTelegramUserId: string | null;
      }
    | undefined;
  let nativeConflict: ManagedPostScheduleCheckpointConflict | undefined;
  const minimumNativeLeadMs = checkpoints?.beforeNativePublicationMutation
    ? placementNativeMinimumLeadMs
    : 0;
  const nativeWindowElapsed = (scheduleAt?: Date) =>
    Boolean(
      scheduleAt &&
      Math.floor(scheduleAt.getTime() / 1_000) * 1_000 - minimumNativeLeadMs <=
        Date.now(),
    );
  return {
    remoteStatusAfterFailure(
      post: Pick<TelegramManagedPost, 'telegramRemoteStatus'>,
      scheduled: boolean,
    ) {
      return scheduled &&
        !nativeHeld &&
        !rescheduleContext.getStore() &&
        post.telegramRemoteStatus === 'NONE'
        ? TelegramManagedPostRemoteStatus.NONE
        : TelegramManagedPostRemoteStatus.UNKNOWN;
    },
    httpError(error: unknown, scheduled: boolean) {
      if (
        scheduled &&
        !nativeHeld &&
        error instanceof TelegramPublicationScheduleElapsed
      )
        return new ManagedPostNativeScheduleWindowElapsed(
          Boolean(checkpoints?.allowOverdueLocal),
        );
      return managedPostScheduleAdmissionHttpError(
        error,
        scheduled && !nativeHeld,
      );
    },
    isOverdueLocalAllowed: (scheduleAt?: Date) =>
      Boolean(
        checkpoints?.allowOverdueLocal && nativeWindowElapsed(scheduleAt),
      ),
    assertScheduleTime(
      scheduleAt: Date | undefined,
      sourceType: TelegramSourceType,
    ) {
      if (
        sourceType === 'MTPROTO' &&
        nativeWindowElapsed(scheduleAt)
      )
        throw new ManagedPostNativeScheduleWindowElapsed(
          Boolean(checkpoints?.allowOverdueLocal),
        );
    },
    get nativeHeld() {
      return nativeHeld;
    },
    get acknowledgedIdentity() {
      return acknowledgedIdentity ?? {};
    },
    throwCheckpointConflict(error: unknown) {
      if (
        nativeConflict ||
        error instanceof ManagedPostScheduleCheckpointConflict
      )
        throw nativeConflict ?? error;
    },
    persistLocal: (post: Schedule, scheduleAt: Date, source: ScheduleSource) =>
      persistLocalManagedPostSchedule(
        prisma,
        post,
        scheduleAt,
        source,
        checkpoints?.beforeLocalPersist,
        checkpoints?.afterSchedulePersisted,
      ),
    persistPreparation<T>(
      action: (tx: Prisma.TransactionClient) => Promise<T>,
      batchOnly = false,
    ) {
      if (
        batchOnly &&
        !managedPostDeliveryContext.getStore()?.batch &&
        !checkpoints?.beforePreparationPersist
      )
        return action(prisma);
      const fence =
        checkpoints?.beforePreparationPersist ??
        checkpoints?.beforeFailurePersist;
      if (!fence) return action(prisma);
      return prisma.$transaction(async (tx) => {
        await fence(tx);
        const result = await action(tx);
        if (managedPostDeliveryContext.getStore()?.batch) await fence(tx);
        return result;
      });
    },
    native(
      post: Schedule,
      scheduleAt: Date | undefined,
      account: NativeScheduleAccount,
      channel: { telegramChatId: string | null },
    ) {
      if (!scheduleAt)
        return managedPostDeliveryContext.getStore()?.batch
          ? {
              expectedTelegramUserId: account.telegramUserId ?? undefined,
              beforeEachSend: () =>
                assertManagedPostDeliveryActive(prisma, post.id),
            }
          : {};
      const { telegramUserId } = account;
      const { telegramChatId } = channel;
      const identity =
        telegramChatId &&
        telegramUserId &&
        normalizeTelegramChannelId(telegramChatId) &&
        /^[1-9]\d*$/.test(telegramUserId)
          ? { telegramChatId, telegramUserId }
          : undefined;
      if (
        (checkpoints?.initialScheduleOnly ||
          checkpoints?.beforeNativeDispatch) &&
        !identity
      )
        throw new ManagedPostScheduleCheckpointConflict(
          'The original Telegram sender and destination must be verified before scheduling.',
        );
      return {
        expectedTelegramUserId: telegramUserId ?? undefined,
        ...(checkpoints?.beforeNativePublicationMutation && {
          beforeEachSend: () =>
            prisma
              .$transaction(async (tx) => {
                if (!nativeHeld)
                  throw new ManagedPostScheduleCheckpointConflict(
                    'The native schedule has no committed admission.',
                  );
                await checkpoints.beforeNativePublicationMutation?.(tx);
                await lockNativeDispatchIdentity(
                  tx,
                  post,
                  scheduleAt,
                  account,
                  identity,
                );
                const nativeBoundary = new Date(
                  Math.floor(scheduleAt.getTime() / 1000) * 1000 -
                    minimumNativeLeadMs,
                );
                const [clock] = await tx.$queryRaw<{ future: boolean }[]>`
                SELECT ((${nativeBoundary.toISOString()}::timestamptz AT TIME ZONE 'UTC')
                  > clock_timestamp() AT TIME ZONE 'UTC') AS future
              `;
                if (!clock?.future)
                  throw new ManagedPostNativeScheduleWindowElapsed();
              })
              .catch((error: unknown) => {
                if (error instanceof ManagedPostScheduleCheckpointConflict)
                  nativeConflict = error;
                throw error;
              }),
        }),
        ...(checkpoints?.captureNativeScheduleCheckpoint && {
          captureNativeScheduleCheckpoint: true,
        }),
        beforeSend: async (
          nativeCheckpoint?: TelegramNativeScheduleCheckpoint,
        ) => {
          try {
            await prisma.$transaction((tx) =>
              admitManagedPostSchedule(
                tx,
                post,
                scheduleAt,
                checkpoints?.beforeNativePublicationMutation
                  ? async (client) => {
                      await checkpoints.beforeNativeDispatch?.(
                        client,
                        nativeCheckpoint,
                      );
                      await lockNativeDispatchIdentity(
                        client,
                        post,
                        scheduleAt,
                        account,
                        identity,
                      );
                    }
                  : checkpoints?.beforeNativeDispatch,
                true,
                account.id,
                identity,
                checkpoints?.allowOverdueLocal,
                minimumNativeLeadMs,
              ),
            );
            nativeHeld = true;
            acknowledgedIdentity = {
              nativeTelegramChatId: identity?.telegramChatId ?? null,
              nativeTelegramUserId: identity?.telegramUserId ?? null,
            };
          } catch (error) {
            // A transport close failure can hide the error that stopped admission.
            if (error instanceof ManagedPostScheduleCheckpointConflict)
              nativeConflict = error;
            throw error;
          }
        },
      };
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

export async function persistLocalManagedPostScheduleInTransaction(
  tx: Prisma.TransactionClient,
  post: Schedule,
  scheduleAt: Date,
  source: ScheduleSource,
  checkpoint?: ManagedPostScheduleCheckpoints['beforeLocalPersist'],
  afterSchedulePersisted?: ManagedPostScheduleCheckpoints['afterSchedulePersisted'],
  publicationSlotId?: string | null,
) {
  if (post.status === TelegramManagedPostStatus.PUBLISHING) {
    throw new ManagedPostScheduleCheckpointConflict(
      'The post is being delivered. Reconcile its publication before scheduling.',
    );
  }
  await admitManagedPostSchedule(tx, post, scheduleAt);
  await checkpoint?.(tx);
  const replacingLocalSchedule =
    post.status === TelegramManagedPostStatus.SCHEDULED;
  let revision = post.updatedAt;
  if (replacingLocalSchedule) {
    if (!post.scheduledAt)
      throw new ManagedPostScheduleCheckpointConflict(changedScheduleMessage);
    await tx.$queryRaw`
      SELECT id FROM "TelegramManagedPost"
      WHERE id = ${post.id} AND "workspaceId" = ${post.workspaceId}
        AND "telegramChannelId" = ${post.telegramChannelId}
      FOR NO KEY UPDATE
    `;
    const [changed] = await tx.$queryRaw<{ updatedAt: Date }[]>`
      UPDATE "TelegramManagedPost"
      SET "scheduledAt" = (${scheduleAt.toISOString()}::timestamptz AT TIME ZONE 'UTC'),
          "updatedAt" = GREATEST(
            date_trunc('milliseconds', clock_timestamp() AT TIME ZONE 'UTC'),
            "updatedAt" + INTERVAL '1 millisecond'
          )
      WHERE id = ${post.id} AND "workspaceId" = ${post.workspaceId}
        AND "telegramChannelId" = ${post.telegramChannelId}
        AND status = 'SCHEDULED' AND "scheduleMode" = 'LOCAL'
        AND "updatedAt" = (${revision.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND "scheduledAt" = (${post.scheduledAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND "scheduledAt" > clock_timestamp() AT TIME ZONE 'UTC'
        AND (${scheduleAt.toISOString()}::timestamptz AT TIME ZONE 'UTC') > clock_timestamp() AT TIME ZONE 'UTC'
      RETURNING "updatedAt"
    `;
    if (!changed)
      throw new ManagedPostScheduleCheckpointConflict(changedScheduleMessage);
    revision = changed.updatedAt;
  }
  const updated = await tx.telegramManagedPost.update({
    where: {
      id: post.id,
      workspaceId: post.workspaceId,
      telegramChannelId: post.telegramChannelId,
      status: post.status,
      updatedAt: revision,
      ...((checkpoint || post.status !== 'DRAFT') && noDeliveryEvidence),
    },
    data: {
      status: TelegramManagedPostStatus.SCHEDULED,
      scheduleMode: 'LOCAL',
      scheduledAt: scheduleAt,
      ...(replacingLocalSchedule && { updatedAt: revision }),
      ...(publicationSlotId !== undefined && { publicationSlotId }),
      publishedAt: null,
      telegramRemoteStatus: TelegramManagedPostRemoteStatus.NONE,
      telegramScheduledMessageIds: [],
      telegramMessageIds: [],
      telegramMessageUrls: [],
      sourceType: source.sourceType,
      sourceId: source.sourceId,
      nativeTelegramChatId: null,
      nativeTelegramUserId: null,
      lastError: null,
      lastTelegramSyncedAt: new Date(),
      lastTelegramSyncNote:
        'Scheduled locally for Bot API delivery; no Telegram scheduled message exists yet.',
    },
    include: managedPostPublisherInclude,
  });
  await releaseManagedPostSchedule(tx, post.id);
  await afterSchedulePersisted?.(tx);
  return updated;
}

export async function persistLocalManagedPostSchedule(
  prisma: PrismaService,
  post: Schedule,
  scheduleAt: Date,
  source: ScheduleSource,
  checkpoint?: ManagedPostScheduleCheckpoints['beforeLocalPersist'],
  afterSchedulePersisted?: ManagedPostScheduleCheckpoints['afterSchedulePersisted'],
) {
  return prisma
    .$transaction((tx) =>
      persistLocalManagedPostScheduleInTransaction(
        tx, post, scheduleAt, source, checkpoint, afterSchedulePersisted,
      ),
    )
    .catch((error: unknown) => {
      throw localManagedPostScheduleError(
        error, Boolean(checkpoint) || post.status === 'SCHEDULED',
      );
    });
}

export function localManagedPostScheduleError(error: unknown, guarded: boolean) {
  if (guarded && error instanceof ManagedPostScheduleAdmissionPending)
    return new ManagedPostScheduleCheckpointConflict(error.message);
  if (
    guarded &&
    (error instanceof ManagedPostScheduleSnapshotChanged ||
      (error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2025' || error.code === 'P2034')))
  )
    return new ManagedPostScheduleCheckpointConflict(changedScheduleMessage);
  return managedPostScheduleAdmissionHttpError(error, true) ?? error;
}
