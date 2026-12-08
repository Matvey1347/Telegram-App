import { ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  Prisma,
  type TelegramManagedPostNativeRescheduleOperation as NativeRow,
} from '@prisma/client';
import type { TelegramNativeRescheduleOperation } from '@telegram-system/shared';
import type { DbDueSample } from '../../../common/db-due-sample';
import { readTelegramImportClock } from './telegram-import-operation-time';
import {
  scheduledPostRescheduleWhere,
  type AdPlacementRescheduleOwner,
} from './telegram-managed-post-rescheduler-repair';

export const NATIVE_RESCHEDULE_UNRESOLVED = [
  'PENDING',
  'RUNNING',
  'UNKNOWN',
] as const;
export const NATIVE_RESCHEDULE_ATTEMPTS = 3;
export type NativeRescheduleClaim = NativeRow;
import { NATIVE_RESCHEDULE_OWNER_PREFIX } from '../../operations/scheduled-tasks/due-work-predicates';
export { NATIVE_RESCHEDULE_OWNER_PREFIX };
export const nativeRescheduleOwner = (id: string) =>
  `${NATIVE_RESCHEDULE_OWNER_PREFIX}${id}`;
export class NativeRescheduleClaimLost extends Error {}
export class NativeRescheduleScopeChanged extends Error {}

export function nativeReschedulePlacementOwner(
  row: NativeRow,
): AdPlacementRescheduleOwner | undefined {
  if (row.adSaleId && row.adSalePlacementId)
    return { adSaleId: row.adSaleId, adSalePlacementId: row.adSalePlacementId };
}

export function nativeRescheduleOperation(
  row: NativeRow,
): TelegramNativeRescheduleOperation {
  return {
    id: row.id,
    postId: row.postId,
    channelId: row.channelId,
    clientCommandId: row.clientCommandId,
    originalScheduledAt: row.originalScheduledAt.toISOString(),
    scheduledAt: row.scheduledAt.toISOString(),
    expectedRevision: row.expectedRevision.toISOString(),
    acceptedAt: row.acceptedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    canCancel: row.status === 'PENDING' && row.attempts === 0,
    originalMessageIds: row.oldMessageIds,
    resultMessageIds: row.newMessageIds,
    ...(row.publishedAt &&
      row.publishedMessageIds.length && {
        publishedAt: row.publishedAt.toISOString(),
        publishedMessageIds: row.publishedMessageIds,
      }),
    status: row.status,
    ...(row.resultRevision && {
      resultRevision: row.resultRevision.toISOString(),
    }),
    ...(row.adSaleId &&
      row.adSalePlacementId &&
      row.expectedPlacementRevision &&
      row.originalPlacementScheduledAt && {
        adPlacement: {
          saleId: row.adSaleId,
          placementId: row.adSalePlacementId,
          expectedRevision: row.expectedPlacementRevision.toISOString(),
          originalScheduledAt: row.originalPlacementScheduledAt.toISOString(),
          ...(row.resultPlacementRevision && {
            resultRevision: row.resultPlacementRevision.toISOString(),
          }),
        },
      }),
    ...(row.vpOperationId &&
      row.vpPublicationId && {
        promotion: {
          operationId: row.vpOperationId,
          publicationId: row.vpPublicationId,
          ...(row.resultPlanRevision && {
            resultPlanRevision: row.resultPlanRevision.toISOString(),
          }),
        },
      }),
    ...(row.errorCode && { errorCode: row.errorCode }),
  };
}

export function ordinaryNativeRescheduleWhere(
  workspaceId: string,
  channelId: string,
  postId: string,
  owner?: AdPlacementRescheduleOwner,
): Prisma.TelegramManagedPostWhereInput {
  return {
    ...scheduledPostRescheduleWhere(workspaceId, channelId, [postId], owner),
    id: postId,
    scheduleMode: 'TELEGRAM_NATIVE',
    sourceType: 'MTPROTO',
    telegramRemoteStatus: 'SCHEDULED',
    origin: 'SYSTEM',
    telegramLinkSource: 'AUTO',
    remoteImportKey: null,
    telegramScheduledMessageIds: { isEmpty: false },
    publishedAt: null,
    sendOperations: { none: {} },
    scheduleAdmission: { is: null },
    OR: [
      { nativeRecovery: { is: null } },
      {
        nativeRecovery: {
          is: { status: { in: ['PREPARED', 'REJECTED', 'ACKED'] } },
        },
      },
    ],
  };
}

/** Scheduled IDs belong to the canonical destination, not a catalog row or sender alias. */
type NativeIdentityScope = {
  workspaceId: string;
  channelId: string;
  postId: string;
  telegramChatId: string;
};
async function assertUniqueNativeIds(
  tx: Prisma.TransactionClient,
  input: NativeIdentityScope,
  ids: string[],
  namespace: 'scheduled' | 'published',
) {
  const field =
    namespace === 'scheduled'
      ? Prisma.sql`other."telegramScheduledMessageIds"`
      : Prisma.sql`other."telegramMessageIds"`;
  const [alias] = await tx.$queryRaw<{ id: string }[]>`
    SELECT other.id FROM "TelegramManagedPost" other
    JOIN "TelegramChannel" channel ON channel.id=other."telegramChannelId" AND channel."workspaceId"=other."workspaceId"
    WHERE other."workspaceId"=${input.workspaceId} AND other.id<>${input.postId}
      AND ${field} && ${ids}::text[]
      AND (channel.id=${input.channelId}
        OR regexp_replace(btrim(channel."telegramChatId"), '^(-100|-)', '')=regexp_replace(btrim(${input.telegramChatId}), '^(-100|-)', '')
        OR regexp_replace(btrim(other."nativeTelegramChatId"), '^(-100|-)', '')=regexp_replace(btrim(${input.telegramChatId}), '^(-100|-)', ''))
    LIMIT 1
  `;
  if (alias)
    throw new ConflictException(
      'Telegram message IDs are referenced by another managed publication.',
    );
}
export function assertUniqueNativeScheduleIdentity(
  tx: Prisma.TransactionClient,
  input: NativeIdentityScope & { oldMessageIds: string[] },
) {
  return assertUniqueNativeIds(tx, input, input.oldMessageIds, 'scheduled');
}
export function assertUniqueNativePublishedIdentity(
  tx: Prisma.TransactionClient,
  input: NativeIdentityScope,
  ids: string[],
) {
  return assertUniqueNativeIds(tx, input, ids, 'published');
}

export async function nextNativeRescheduleDue(
  prisma: Prisma.TransactionClient,
) {
  const [row] = await prisma.$queryRaw<DbDueSample[]>`
    SELECT "dueAt", clock_timestamp() AT TIME ZONE 'UTC' AS "dbNow"
    FROM "TelegramManagedPostNativeRescheduleOperation"
    WHERE status IN ('PENDING', 'RUNNING') AND "dueAt" IS NOT NULL
    ORDER BY "dueAt", id LIMIT 1`;
  return row ?? null;
}

export async function claimNativeReschedule(prisma: Prisma.TransactionClient) {
  const [row] = await prisma.$queryRaw<NativeRescheduleClaim[]>`
    WITH candidate AS (
      SELECT id FROM "TelegramManagedPostNativeRescheduleOperation"
      WHERE status IN ('PENDING', 'RUNNING') AND "dueAt" <= (statement_timestamp() AT TIME ZONE 'UTC')
      ORDER BY "dueAt", id LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE "TelegramManagedPostNativeRescheduleOperation" operation
    SET status = 'RUNNING', "claimToken" = ${randomUUID()},
        "dueAt" = (clock_timestamp() AT TIME ZONE 'UTC') + INTERVAL '120 seconds',
        "attempts" = operation."attempts" + 1, "updatedAt" = clock_timestamp() AT TIME ZONE 'UTC'
    FROM candidate WHERE operation.id = candidate.id RETURNING operation.*`;
  return row ?? null;
}

export async function assertNativeRescheduleClaim(
  tx: Prisma.TransactionClient,
  row: NativeRescheduleClaim,
  requireFuture = false,
  verifyMembership = true,
) {
  const [live] = await tx.$queryRaw<Array<{ dueAt: Date }>>`
    SELECT "dueAt" FROM "TelegramManagedPostNativeRescheduleOperation"
    WHERE id = ${row.id} AND "workspaceId" = ${row.workspaceId} AND "actorUserId" = ${row.actorUserId}
      AND status = 'RUNNING' AND "claimToken" = ${row.claimToken} FOR UPDATE`;
  const now = await readTelegramImportClock(tx);
  if (!live?.dueAt || live.dueAt <= now) throw new NativeRescheduleClaimLost();
  if (verifyMembership) {
    const [member] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "WorkspaceMember" WHERE "workspaceId" = ${row.workspaceId} AND "userId" = ${row.actorUserId} FOR SHARE`;
    if (!member) throw new NativeRescheduleScopeChanged();
  }
  if (
    requireFuture &&
    (row.originalScheduledAt <= now || row.scheduledAt <= now)
  )
    throw new NativeRescheduleScopeChanged();
  return now;
}

export async function assertNativeRescheduleSource(
  tx: Prisma.TransactionClient,
  row: NativeRescheduleClaim,
) {
  const [identity] = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT channel.id FROM "TelegramChannel" channel
    JOIN "TelegramUserAccountIntegration" account ON account."workspaceId" = channel."workspaceId"
    WHERE channel.id = ${row.channelId} AND channel."workspaceId" = ${row.workspaceId}
      AND channel."telegramChatId" = ${row.telegramChatId} AND channel."isActive" AND channel."archivedAt" IS NULL
      AND account.id = ${row.sourceId} AND account."telegramUserId" = ${row.telegramUserId}
      AND account."isActive" AND account.status = 'connected' FOR SHARE OF channel, account`;
  if (!identity) throw new NativeRescheduleScopeChanged();
}

export async function checkpointNativeReschedule(
  tx: Prisma.TransactionClient,
  row: NativeRescheduleClaim,
  result:
    | { status: 'SUCCESS'; resultRevision: Date; newMessageIds: string[] }
    | { status: 'FAILED' | 'UNKNOWN'; errorCode: string }
    | { status: 'PENDING'; retryAfterMs: number },
) {
  const now = await assertNativeRescheduleClaim(tx, row, false, false);
  const changed =
    await tx.telegramManagedPostNativeRescheduleOperation.updateMany({
      where: {
        id: row.id,
        workspaceId: row.workspaceId,
        actorUserId: row.actorUserId,
        claimToken: row.claimToken,
        status: 'RUNNING',
        dueAt: { gt: now },
      },
      data: {
        status: result.status,
        claimToken: null,
        updatedAt: now,
        dueAt:
          result.status === 'PENDING'
            ? new Date(+now + result.retryAfterMs)
            : null,
        ...(result.status === 'SUCCESS'
          ? {
              resultRevision: result.resultRevision,
              newMessageIds: result.newMessageIds,
              errorCode: null,
            }
          : result.status === 'PENDING'
            ? {}
            : { errorCode: result.errorCode }),
      },
    });
  if (changed.count !== 1) throw new NativeRescheduleClaimLost();
}
