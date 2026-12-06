import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import type { MutualPromotionBotNotificationService } from './mutual-promotion-bot-notification.service';
import { ManagedPostScheduleCheckpointConflict } from '../../telegram/telegram-channels/telegram-managed-post-schedule-admission';
import type { TelegramManagedPostPublicationService } from '../../telegram/telegram-channels/telegram-managed-post-publication.service';
import { runMutualPromotionBounded } from './mutual-promotion-lifecycle.utils';

type NativeClaim = {
  folderPostId: string;
  leaseOwner: string;
  attempts: number;
  confirmation: boolean;
};

const LEASE_MS = 15 * 60_000;
const MAX_ATTEMPTS = 4;

// A separate queue is intentionally invisible to an older lifecycle worker
// during rolling deployment. Only the existing maintenance timer reads it.
export async function nextNativePreparationDueAt(prisma: PrismaService) {
  const work = await prisma.mutualPromotionNativePreparation.findFirst({
    where: { dueAt: { not: null } },
    orderBy: [{ dueAt: 'asc' }, { folderPostId: 'asc' }],
    select: { dueAt: true },
  });
  return work?.dueAt ?? null;
}

async function claimNativePreparation(prisma: PrismaService) {
  const owner = randomUUID();
  const [work] = await prisma.$queryRaw<NativeClaim[]>`
    WITH candidate AS MATERIALIZED (
      SELECT "folderPostId" FROM "MutualPromotionNativePreparation"
      WHERE "dueAt" <= (statement_timestamp() AT TIME ZONE 'UTC')
      ORDER BY "dueAt", "folderPostId"
      LIMIT 1 FOR UPDATE SKIP LOCKED
    ), clock AS MATERIALIZED (
      SELECT "folderPostId", (clock_timestamp() AT TIME ZONE 'UTC') AS now
      FROM candidate
    )
    UPDATE "MutualPromotionNativePreparation" AS preparation
    SET "leaseOwner" = ${owner},
        "dueAt" = clock.now + (${LEASE_MS}::double precision * INTERVAL '1 millisecond'),
        "attempts" = preparation."attempts" + 1
    FROM clock
    WHERE preparation."folderPostId" = clock."folderPostId"
    RETURNING preparation."folderPostId", preparation."leaseOwner", preparation."attempts", preparation."confirmation"
  `;
  return work ?? null;
}

async function assertLive(
  tx: Prisma.TransactionClient,
  claim: NativeClaim,
): Promise<Date> {
  const [work] = await tx.$queryRaw<{ now: Date }[]>`
    WITH locked AS MATERIALIZED (
      SELECT "dueAt" FROM "MutualPromotionNativePreparation"
      WHERE "folderPostId" = ${claim.folderPostId} AND "leaseOwner" = ${claim.leaseOwner}
      FOR UPDATE
    ), clock AS MATERIALIZED (
      SELECT "dueAt", (clock_timestamp() AT TIME ZONE 'UTC') AS now FROM locked
    )
    SELECT now FROM clock WHERE "dueAt" > now
  `;
  if (!work)
    throw new ManagedPostScheduleCheckpointConflict(
      'Folder native preparation lease expired.',
    );
  return work.now;
}

async function finish(
  prisma: PrismaService,
  claim: NativeClaim,
  retry: boolean,
  folderId?: string,
) {
  await prisma.$transaction(async (tx) => {
    // Serialize the last preparation transition. Neither two finishing
    // preparations nor cancellation can both conclude they own the wake.
    if (folderId)
      await acquirePostgresTransactionLock(
        tx,
        `mutual-promotion-folder:${folderId}`,
      );
    const now = await assertLive(tx, claim);
    const retryAt =
      retry && claim.attempts < MAX_ATTEMPTS
        ? new Date(now.getTime() + 30_000 * 2 ** (claim.attempts - 1))
        : null;
    await tx.mutualPromotionNativePreparation.updateMany({
      where: {
        folderPostId: claim.folderPostId,
        leaseOwner: claim.leaseOwner,
        dueAt: { gt: now },
      },
      data: {
        leaseOwner: null,
        dueAt: retryAt,
      },
    });
    if (folderId && !claim.confirmation && !retryAt) {
      const another = await tx.mutualPromotionNativePreparation.findFirst({
        where: { folderPost: { folderId }, dueAt: { not: null } },
        select: { folderPostId: true },
      });
      if (!another) {
        await tx.mutualPromotionNativePreparation.update({
          where: { folderPostId: claim.folderPostId },
          data: { confirmation: true, dueAt: now, attempts: 0 },
        });
      }
    }
  });
}

async function prepare(
  prisma: PrismaService,
  publication: TelegramManagedPostPublicationService,
  confirmation: MutualPromotionBotNotificationService | undefined,
  claim: NativeClaim,
) {
  const now = await prisma.$transaction((tx) => assertLive(tx, claim));
  const logicalPost = await prisma.mutualPromotionFolderPost.findUnique({
    where: { id: claim.folderPostId },
    select: {
      workspaceId: true,
      folderId: true,
      scheduledAt: true,
      folder: { select: { status: true, endsAt: true } },
    },
  });
  if (
    !logicalPost ||
    !['SCHEDULED', 'ACTIVE'].includes(logicalPost.folder.status) ||
    logicalPost.folder.endsAt <= now ||
    (!claim.confirmation && logicalPost.scheduledAt <= now)
  ) {
    await finish(prisma, claim, false);
    return;
  }

  if (claim.confirmation) {
    const [accepted] = await prisma.$queryRaw<{ allAccepted: boolean }[]>`
      SELECT NOT EXISTS (
        SELECT 1 FROM "MutualPromotionPostDelivery" delivery
        JOIN "MutualPromotionFolderPost" logical_post ON logical_post."id" = delivery."folderPostId"
        LEFT JOIN "TelegramManagedPost" managed ON managed."id" = delivery."managedPostId"
          AND managed."workspaceId" = delivery."workspaceId"
          AND managed."telegramChannelId" = delivery."telegramChannelId"
        LEFT JOIN "TelegramManagedPostScheduleAdmission" admission ON admission."postId" = managed."id"
        LEFT JOIN "TelegramManagedPostNativeRecovery" recovery ON recovery."postId" = managed."id"
        WHERE logical_post."folderId" = ${logicalPost.folderId}
          AND delivery."workspaceId" = ${logicalPost.workspaceId}
          AND (
            delivery."status" IN ('DELETED', 'DELETING', 'SKIPPED')
            OR managed."id" IS NULL OR admission."postId" IS NOT NULL
            OR managed."telegramRemoteStatus" IN ('UNKNOWN', 'AUTO_DELETED')
            OR managed."deliveryClaimOwner" LIKE 'native-cancel%'
            OR managed."deliveryClaimOwner" LIKE 'reschedule:%'
            OR (recovery."postId" IS NOT NULL AND recovery."status" NOT IN ('ACKED', 'REJECTED'))
            OR (recovery."status" = 'ACKED' AND (
                cardinality(recovery."newMessageIds") = 0
                OR NOT (recovery."newMessageIds" <@ (
                  managed."telegramScheduledMessageIds" || managed."telegramMessageIds"
                ))))
            OR NOT COALESCE((
              (managed."status" = 'PUBLISHED' AND cardinality(managed."telegramMessageIds") > 0)
              OR (managed."status" = 'SCHEDULED' AND managed."scheduledAt" = logical_post."scheduledAt"
                AND (managed."scheduleMode" = 'LOCAL'
                  OR (managed."scheduleMode" = 'TELEGRAM_NATIVE' AND managed."telegramRemoteStatus" = 'SCHEDULED'
                    AND cardinality(managed."telegramScheduledMessageIds") > 0)))
            ), false)
          )
      ) AS "allAccepted"
    `;
    // Scheduled confirmations retain their existing best-effort semantics.
    // Retire the one-time wake before notifying: if delivery is uncertain,
    // we never allow another worker to send a duplicate confirmation.
    await finish(prisma, claim, false);
    if (
      accepted?.allAccepted &&
      (await prisma.mutualPromotionFolder.findFirst({
        where: {
          id: logicalPost.folderId,
          workspaceId: logicalPost.workspaceId,
          status: { in: ['SCHEDULED', 'ACTIVE'] },
          endsAt: { gt: new Date() },
        },
        select: { id: true },
      }))
    )
      await confirmation?.sendScheduledOnce(logicalPost.folderId);
    return;
  }

  const deliveries = await prisma.mutualPromotionPostDelivery.findMany({
    where: {
      folderPostId: claim.folderPostId,
      workspaceId: logicalPost.workspaceId,
      status: { in: ['PENDING', 'FAILED'] },
      managedPost: {
        is: {
          status: 'DRAFT',
          scheduleMode: null,
          scheduledAt: logicalPost.scheduledAt,
          scheduleAdmission: null,
          deliveryClaimOwner: null,
        },
      },
    },
    select: { id: true, managedPostId: true, telegramChannelId: true },
  });

  let retry = false;
  await runMutualPromotionBounded(deliveries, 4, async (delivery) => {
    if (!delivery.managedPostId) return;
    const checkLease = async (tx: Prisma.TransactionClient) => {
      await assertLive(tx, claim);
    };
    // Check before transport preparation as well as at its irreversible
    // native admission and the acknowledgement projection transaction.
    await prisma.$transaction(checkLease);
    try {
      await publication.publishManagedPost(
        logicalPost.workspaceId,
        delivery.telegramChannelId,
        delivery.managedPostId,
        logicalPost.scheduledAt,
        'IMAGES_THEN_TEXT',
        undefined,
        true,
        undefined,
        {
          initialScheduleOnly: true,
          beforeNativeDispatch: checkLease,
          afterSchedulePersisted: checkLease,
          beforeFailurePersist: checkLease,
        },
      );
    } catch {
      // Restore only a positively pre-dispatch failure (no native admission,
      // journal, remote IDs, claim or unknown status). The lease guards even
      // this local reset. Any possibly sent stage remains on verification.
      await prisma.$transaction(async (tx) => {
        await checkLease(tx);
        await tx.telegramManagedPost.updateMany({
          where: {
            id: delivery.managedPostId!,
            workspaceId: logicalPost.workspaceId,
            telegramChannelId: delivery.telegramChannelId,
            scheduledAt: logicalPost.scheduledAt,
            status: 'FAILED',
            scheduleMode: null,
            telegramRemoteStatus: 'NONE',
            deliveryClaimOwner: null,
            deliveryClaimExpiresAt: null,
            telegramMessageIds: { isEmpty: true },
            telegramScheduledMessageIds: { isEmpty: true },
            scheduleAdmission: { is: null },
            nativeRecovery: { is: null },
            sendOperations: { none: {} },
            mutualPromotionDelivery: {
              is: {
                folderPost: {
                  folderId: logicalPost.folderId,
                  folder: { status: { in: ['SCHEDULED', 'ACTIVE'] } },
                },
              },
            },
          },
          data: { status: 'DRAFT', lastError: null },
        });
      });
      retry = true;
    }
  });
  await finish(prisma, claim, retry, logicalPost.folderId);
}

/** No queue scans or timer registration: called by existing maintenance only. */
export async function processNativePreparations(
  prisma: PrismaService,
  publication: TelegramManagedPostPublicationService,
  confirmation: MutualPromotionBotNotificationService | undefined,
  limit = 2,
) {
  for (let index = 0; index < Math.max(1, Math.min(limit, 4)); index += 1) {
    const claim = await claimNativePreparation(prisma);
    if (!claim) return;
    try {
      await prepare(prisma, publication, confirmation, claim);
    } catch (error) {
      // Lease loss cannot update the replacement's dueAt or outcome. Other
      // transient failures use the existing durable lease as their retry.
      if (!(error instanceof ManagedPostScheduleCheckpointConflict))
        throw error;
    }
  }
}
