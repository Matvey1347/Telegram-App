import {
  enqueueNativePublicationNotification,
  NATIVE_PUBLICATION_NOTIFICATION_WAKE_KEY,
} from './telegram-ad-sales-native-publication-notification.store';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { NATIVE_PUBLICATION_LINEAGE_WAKE_KEY } from './telegram-ad-sales-native-publication-due.store';
import {
  validNativeScheduleCheckpoint,
  type TelegramNativeScheduleCheckpoint,
} from '@api/telegram/shared/mtproto/telegram-native-schedule-lineage';
import { advanceDraftScheduleSaleVersion } from './telegram-ad-sale-placement-draft-schedule-guard';
import { recordPlacementNativeScheduleAck } from '../telegram-channels/telegram-managed-post-placement-schedule-ack';
import { ConflictException } from '@nestjs/common';
import type {
  Prisma,
  TelegramAdSalePlacementDraftScheduleOperation,
} from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  ManagedPostScheduleCheckpointConflict,
  managedPostScheduleContentHash,
} from '../telegram-channels/telegram-managed-post-schedule-admission';
import {
  assertAcceptedLinkSchedule,
  assertNoUnresolvedLinkDelivery,
  assertUnclaimedDraft,
  readPlacementLinkTarget,
} from './telegram-ad-sale-placement-link-fence';
import type { PlacementWriteFence } from './telegram-ad-sale-placement-edit-fence';
import {
  advancePlacementDraftSchedule,
  assertLivePlacementDraftSchedule,
  PlacementDraftScheduleClaimLost,
  settleVerifiedPlacementDraftSchedule,
  type PlacementDraftScheduleClaim,
} from './telegram-ad-sales-placement-draft-schedule-store';
import type { TelegramAdSalesService } from './telegram-ad-sales.service';
import type { CreatePlacementManagedPostDto } from './dto';
import { recoverAcceptedAdPlacementSchedule } from './telegram-ad-single-placement-publication';
import { notifyManagedPostSchedulePersisted } from '../telegram-channels/managed-post-publication-wake';

type ScheduleClaim = Extract<
  PlacementDraftScheduleClaim,
  { phase: 'SCHEDULE' }
>;
type DraftClaim = Extract<PlacementDraftScheduleClaim, { phase: 'DRAFT' }>;

const changed = () =>
  new ManagedPostScheduleCheckpointConflict(
    'The accepted placement or its original draft has changed.',
  );

type PlacementAddress = Pick<
  PlacementDraftScheduleClaim,
  | 'telegramAdSalePlacementId'
  | 'telegramAdSaleId'
  | 'workspaceId'
  | 'telegramChannelId'
>;

function placementScope(claim: PlacementAddress) {
  return {
    id: claim.telegramAdSalePlacementId,
    telegramAdSaleId: claim.telegramAdSaleId,
    workspaceId: claim.workspaceId,
    telegramChannelId: claim.telegramChannelId,
  };
}

async function requirePlacement(
  tx: Prisma.TransactionClient,
  claim: PlacementDraftScheduleClaim | VerifiedOperation,
  authorize: PlacementWriteFence,
) {
  // Native admission takes the post lock before invoking this callback.
  // Limit waiting on authorization rows and preserve placement NOWAIT.
  await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
  await authorize(tx, claim.workspaceId);
  if (claim.phase !== 'VERIFY')
    await assertLivePlacementDraftSchedule(tx, claim);
  const placement = await tx.telegramAdSalePlacement.findFirst({
    where: {
      ...placementScope(claim),
      status: 'RESERVED',
      scheduledAt: claim.bookedAt,
      updatedAt:
        claim.phase === 'DRAFT'
          ? claim.expectedUpdatedAt
          : claim.attachedPlacementUpdatedAt,
      managedPostId: claim.managedPostId,
      telegramPostId: null,
      publishedAt: null,
      deletedAt: null,
      plannedDeleteAt: null,
      scheduledManagedAt: null,
      completedAt: null,
      attachmentIdempotencyKey: null,
      lastDeletionAttemptAt: null,
      lastDeletionError: null,
      telegramChannel: { workspaceId: claim.workspaceId, isActive: true },
      telegramAdProductId: claim.telegramAdProductId,
      timezone: claim.timezone,
      topDurationMinutesSnapshot: claim.topDurationMinutesSnapshot,
      feedDurationHoursSnapshot: claim.feedDurationHoursSnapshot,
      deleteAfterHoursSnapshot: claim.deleteAfterHoursSnapshot,
      isPermanentSnapshot: claim.isPermanentSnapshot,
      sale: {
        workspaceId: claim.workspaceId,
        status: { in: ['RESERVED', 'CONFIRMED', 'IN_PROGRESS'] },
      },
    },
  });
  if (!placement) throw changed();
  return placement;
}

async function guardDraftSchedule(
  tx: Prisma.TransactionClient,
  claim: ScheduleClaim | VerifiedOperation,
  authorize: PlacementWriteFence,
  mode: 'prepare' | 'local' | 'admit-native' | 'native-mutation' | 'accepted',
  nativeCheckpoint?: TelegramNativeScheduleCheckpoint,
) {
  const placement = await requirePlacement(tx, claim, authorize);
  const post = await readPlacementLinkTarget(
    tx,
    placement,
    claim.managedPostId,
  );
  const hash = managedPostScheduleContentHash(post);
  if (hash !== claim.attachedPostContentHash) throw changed();
  if (mode === 'accepted') {
    // The canonical publisher already committed the ACK. A second local
    // transaction may project that exact accepted schedule without a send.
    if (post.status !== 'SCHEDULED') throw changed();
    assertNoUnresolvedLinkDelivery(post);
    const ack = await tx.telegramAdSalePlacementNativeScheduleAck.findUnique({
      where: { operationId: claim.id, workspaceId: claim.workspaceId },
    });
    if (
      (post.scheduleMode === 'TELEGRAM_NATIVE' ||
        claim.nativeDispatchStartedAt) &&
      !ack
    )
      throw changed();
    if (
      ack &&
      (ack.managedPostId !== post.id ||
        ack.bookedAt.getTime() !== claim.bookedAt.getTime() ||
        ack.postUpdatedAt.getTime() !== post.updatedAt.getTime() ||
        post.scheduleMode !== 'TELEGRAM_NATIVE' ||
        post.sourceType !== 'MTPROTO' ||
        post.sourceId !== ack.sourceId ||
        post.nativeTelegramChatId !== ack.telegramChatId ||
        post.nativeTelegramUserId !== ack.telegramUserId ||
        JSON.stringify(post.telegramScheduledMessageIds) !==
          JSON.stringify(ack.scheduledMessageIds))
    )
      throw changed();
    await assertAcceptedLinkSchedule(tx, post, placement, {
      acceptedAck: Boolean(ack),
    });
    return;
  }
  if (
    claim.phase === 'VERIFY' ||
    post.updatedAt.getTime() !== claim.attachedPostUpdatedAt.getTime()
  )
    throw changed();
  const admission = post.scheduleAdmission;
  if (mode !== 'prepare') {
    const expectedSecond = Math.floor(claim.bookedAt.getTime() / 1000) * 1000;
    if (
      !admission ||
      admission.workspaceId !== claim.workspaceId ||
      admission.channelId !== claim.telegramChannelId ||
      admission.scheduledAt.getTime() !== expectedSecond ||
      admission.payloadHash !== hash ||
      (mode === 'admit-native' || mode === 'native-mutation'
        ? !admission.nativeSourceId ||
          !admission.nativeTelegramChatId ||
          !admission.nativeTelegramUserId ||
          admission.nativeBookedAt?.getTime() !== claim.bookedAt.getTime()
        : admission.nativeSourceId !== null ||
          admission.nativeBookedAt !== null)
    )
      throw changed();
  }
  assertUnclaimedDraft(
    mode === 'prepare' ? post : { ...post, scheduleAdmission: null },
  );
  if (mode === 'admit-native') {
    if (!nativeCheckpoint || !validNativeScheduleCheckpoint(nativeCheckpoint))
      throw changed();
    const marked = await tx.$executeRaw`
      UPDATE "TelegramAdSalePlacementDraftScheduleOperation"
      SET "nativeDispatchStartedAt" = clock_timestamp() AT TIME ZONE 'UTC',
          "nativeUpdatesCheckpoint" = ${JSON.stringify(nativeCheckpoint)}::jsonb
      WHERE id=${claim.id}::uuid AND "workspaceId"=${claim.workspaceId}
        AND owner=${claim.owner} AND phase='SCHEDULE' AND "nativeDispatchStartedAt" IS NULL
    `;
    if (marked !== 1) throw changed();
    const postMarked = await tx.$executeRaw`
      UPDATE "TelegramManagedPost" SET "nativeScheduleLineageRequired"=true
      WHERE id=${claim.managedPostId} AND "workspaceId"=${claim.workspaceId}
        AND "telegramChannelId"=${claim.telegramChannelId} AND status='DRAFT'
    `;
    if (postMarked !== 1) throw changed();
  } else if (mode === 'native-mutation') {
    const row =
      await tx.telegramAdSalePlacementDraftScheduleOperation.findUnique({
        where: {
          id: claim.id,
          owner: claim.owner,
          workspaceId: claim.workspaceId,
        },
        select: {
          nativeDispatchStartedAt: true,
          nativeUpdatesCheckpoint: true,
        },
      });
    if (!row?.nativeDispatchStartedAt || !row.nativeUpdatesCheckpoint)
      throw changed();
  } else if (claim.nativeDispatchStartedAt) throw changed();
}

async function readScheduledResult(
  tx: Prisma.TransactionClient,
  claim: ScheduleClaim | VerifiedOperation,
) {
  const placement = await tx.telegramAdSalePlacement.findFirst({
    where: {
      ...placementScope(claim),
      managedPostId: claim.managedPostId,
      status: 'SCHEDULED',
      scheduledAt: claim.bookedAt,
      scheduledManagedAt: claim.bookedAt,
    },
    select: { updatedAt: true },
  });
  const post = await tx.telegramManagedPost.findFirst({
    where: {
      id: claim.managedPostId,
      workspaceId: claim.workspaceId,
      telegramChannelId: claim.telegramChannelId,
      status: 'SCHEDULED',
      scheduledAt: claim.bookedAt,
    },
    select: { updatedAt: true, nativeScheduleLineageRequired: true },
  });
  if (!placement || !post) throw changed();
  await advanceDraftScheduleSaleVersion(
    tx,
    claim.workspaceId,
    claim.telegramAdSaleId,
    true,
  );
  const armed =
    post.nativeScheduleLineageRequired &&
    (await tx.$executeRaw`
    UPDATE "TelegramAdSalePlacementNativeScheduleAck" ack
    SET "publicationCheckDueAt"=GREATEST(ack."bookedAt" + INTERVAL '5 seconds', clock_timestamp() AT TIME ZONE 'UTC')
    FROM "TelegramAdSalePlacementDraftScheduleOperation" operation
    WHERE ack."operationId"=${claim.id}::uuid AND operation.id=ack."operationId"
      AND operation."workspaceId"=ack."workspaceId" AND ack."workspaceId"=${claim.workspaceId}
      AND operation."managedPostId"=ack."managedPostId" AND ack."managedPostId"=${claim.managedPostId}
      AND operation."bookedAt"=ack."bookedAt" AND operation."nativeUpdatesCheckpoint" IS NOT NULL
      AND ack."publicationVerifiedAt" IS NULL AND ack."publicationCheckDueAt" IS NULL
      AND ack."publicationCheckAttempts"=0
  `) === 1;
  return {
    armed,
    resultPlacementUpdatedAt: placement.updatedAt,
    resultPostUpdatedAt: post.updatedAt,
  };
}

async function settleScheduled(
  tx: Prisma.TransactionClient,
  claim: ScheduleClaim,
) {
  const { armed, ...result } = await readScheduledResult(tx, claim);
  await advancePlacementDraftSchedule(tx, claim, {
    phase: 'SCHEDULED',
    ...result,
  });
  const notificationArmed = await enqueueNativePublicationNotification(
    tx,
    claim.workspaceId,
    claim.telegramAdSaleId,
    'SCHEDULED',
  );
  return { armed, notificationArmed };
}

type VerifiedOperation = Omit<
  TelegramAdSalePlacementDraftScheduleOperation,
  'phase' | 'managedPostId' | 'attachedPlacementUpdatedAt'
> & {
  phase: 'VERIFY';
  managedPostId: string;
  attachedPlacementUpdatedAt: Date;
};

/** Read back an already accepted exact schedule. This path cannot send. */
export async function verifyPlacementDraftSchedule(
  prisma: PrismaService,
  operation: TelegramAdSalePlacementDraftScheduleOperation,
  authorize: PlacementWriteFence,
) {
  if (
    operation.phase !== 'VERIFY' ||
    !operation.managedPostId ||
    !operation.attachedPlacementUpdatedAt
  )
    return;
  const claim: VerifiedOperation = {
    ...operation,
    phase: operation.phase,
    managedPostId: operation.managedPostId,
    attachedPlacementUpdatedAt: operation.attachedPlacementUpdatedAt,
  };
  let armed = false;
  let notificationArmed = false;
  try {
    const placement = await recoverAcceptedAdPlacementSchedule(
      prisma,
      {
        ...placementScope(claim),
        managedPostId: claim.managedPostId,
        scheduledAt: claim.bookedAt,
        updatedAt: claim.attachedPlacementUpdatedAt,
      },
      async (tx) => {
        const { armed: dueArmed, ...result } = await readScheduledResult(
          tx,
          claim,
        );
        armed = dueArmed;
        await settleVerifiedPlacementDraftSchedule(tx, claim, result);
        notificationArmed = await enqueueNativePublicationNotification(
          tx,
          claim.workspaceId,
          claim.telegramAdSaleId,
          'SCHEDULED',
        );
      },
      (tx) => guardDraftSchedule(tx, claim, authorize, 'accepted'),
    );
    notifyManagedPostSchedulePersisted(placement, claim.bookedAt);
  } finally {
    if (armed)
      notifyScheduledTaskDueWorkChanged(NATIVE_PUBLICATION_LINEAGE_WAKE_KEY);
    if (notificationArmed)
      notifyScheduledTaskDueWorkChanged(
        NATIVE_PUBLICATION_NOTIFICATION_WAKE_KEY,
      );
  }
}

export async function executePlacementDraftCreation(
  sales: TelegramAdSalesService,
  claim: DraftClaim,
  authorize: PlacementWriteFence,
) {
  // Durable admission writes normalized fields from the validated create DTO.
  const draft = claim.draft as CreatePlacementManagedPostDto;
  await sales.createManagedPostFromPlacement(
    claim.actorUserId,
    claim.telegramAdSaleId,
    claim.telegramAdSalePlacementId,
    draft,
    {
      channelId: claim.telegramChannelId,
      bookedAt: claim.bookedAt,
      expectedPlacementUpdatedAt: claim.expectedUpdatedAt,
      beforeCreation: async (tx) => {
        await requirePlacement(tx, claim, authorize);
      },
      afterAttachment: async (tx, managedPostId) => {
        const placement = await tx.telegramAdSalePlacement.findFirstOrThrow({
          where: { ...placementScope(claim), managedPostId },
          select: { updatedAt: true },
        });
        const post = await readPlacementLinkTarget(
          tx,
          placementScope(claim),
          managedPostId,
        );
        assertUnclaimedDraft(post);
        await advanceDraftScheduleSaleVersion(
          tx,
          claim.workspaceId,
          claim.telegramAdSaleId,
        );
        await advancePlacementDraftSchedule(tx, claim, {
          phase: 'SCHEDULE',
          managedPostId,
          attachedPlacementUpdatedAt: placement.updatedAt,
          attachedPostUpdatedAt: post.updatedAt,
          attachedPostContentHash: managedPostScheduleContentHash(post),
        });
      },
    },
  );
}

export async function executePlacementDraftSchedule(
  sales: TelegramAdSalesService,
  claim: ScheduleClaim,
  authorize: PlacementWriteFence,
  projectAcceptedOnly: boolean,
) {
  const fence =
    (mode: Parameters<typeof guardDraftSchedule>[3]) =>
    async (
      tx: Prisma.TransactionClient,
      checkpoint?: TelegramNativeScheduleCheckpoint,
    ) => {
      try {
        await guardDraftSchedule(tx, claim, authorize, mode, checkpoint);
      } catch (error) {
        if (
          error instanceof ConflictException ||
          error instanceof PlacementDraftScheduleClaimLost
        )
          throw new ManagedPostScheduleCheckpointConflict(
            'The placement schedule can no longer be applied.',
            { cause: error },
          );
        throw error;
      }
    };
  let armed = false;
  let notificationArmed = false;
  try {
    await sales.schedulePlacement(
      claim.actorUserId,
      claim.telegramAdSaleId,
      claim.telegramAdSalePlacementId,
      {},
      {
        confirm: false,
        checkout: {
          channelId: claim.telegramChannelId,
          bookedAt: claim.bookedAt,
          managedPostId: claim.managedPostId,
          beforeNativeDispatch: fence('admit-native'),
          afterProjection: async (tx) => {
            ({ armed, notificationArmed } = await settleScheduled(tx, claim));
          },
          initialDraft: {
            expectedPlacementUpdatedAt: claim.attachedPlacementUpdatedAt,
            projectAcceptedOnly,
            beforePreparationPersist: fence('prepare'),
            beforeNativeAckRelease: async (tx, post) => {
              const admission =
                await tx.telegramManagedPostScheduleAdmission.findUnique({
                  where: { postId: claim.managedPostId },
                });
              await recordPlacementNativeScheduleAck(
                tx,
                admission,
                post,
                claim.id,
              );
            },
            beforeNativePublicationMutation: fence('native-mutation'),
            beforeLocalPersist: fence('local'),
            beforeAcceptedProjection: fence('accepted'),
          },
        },
      },
    );
  } finally {
    if (armed)
      notifyScheduledTaskDueWorkChanged(NATIVE_PUBLICATION_LINEAGE_WAKE_KEY);
    if (notificationArmed)
      notifyScheduledTaskDueWorkChanged(
        NATIVE_PUBLICATION_NOTIFICATION_WAKE_KEY,
      );
  }
}
