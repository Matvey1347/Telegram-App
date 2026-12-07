import type { DbDueSample } from '../../../common/db-due-sample';
import { randomUUID } from 'node:crypto';
import {
  Prisma,
  type TelegramAdSalePlacementDraftScheduleOperation as Operation,
} from '@prisma/client';

type OperationAddress = Pick<
  Operation,
  | 'id'
  | 'workspaceId'
  | 'actorUserId'
  | 'telegramAdSaleId'
  | 'telegramAdSalePlacementId'
>;
function operationAddress({
  id,
  workspaceId,
  actorUserId,
  telegramAdSaleId,
  telegramAdSalePlacementId,
}: OperationAddress) {
  return {
    id,
    workspaceId,
    actorUserId,
    telegramAdSaleId,
    telegramAdSalePlacementId,
  };
}

export type PlacementDraftScheduleLease = OperationAddress & {
  phase: 'DRAFT' | 'SCHEDULE';
  owner: string;
};
type DraftAttachment = {
  managedPostId: string;
  attachedPlacementUpdatedAt: Date;
  attachedPostUpdatedAt: Date;
  attachedPostContentHash: string;
};
type ScheduleResult = {
  resultPlacementUpdatedAt: Date;
  resultPostUpdatedAt: Date;
};
export type PlacementDraftScheduleClaim = OperationAddress &
  Pick<
    Operation,
    | 'clientCommandId'
    | 'telegramChannelId'
    | 'bookedAt'
    | 'nativeDispatchStartedAt'
    | 'expectedUpdatedAt'
    | 'telegramAdProductId'
    | 'timezone'
    | 'topDurationMinutesSnapshot'
    | 'feedDurationHoursSnapshot'
    | 'deleteAfterHoursSnapshot'
    | 'isPermanentSnapshot'
    | 'attempts'
    | 'errorCode'
  > & { dueAt: Date; owner: string } & (
    | ({ phase: 'DRAFT'; draft: Prisma.JsonObject } & {
        [K in keyof DraftAttachment]: null;
      })
    | ({ phase: 'SCHEDULE'; draft: null } & DraftAttachment)
  );

type Retry = {
  phase: 'DRAFT' | 'SCHEDULE';
  delayMs: number;
  errorCode?: string;
};
type DraftAttached = { phase: 'SCHEDULE' } & DraftAttachment;
type Scheduled = { phase: 'SCHEDULED' } & ScheduleResult;
type Blocked = { phase: 'VERIFY' | 'FAILED'; errorCode: string };
export type PlacementDraftScheduleOutcome =
  | Retry
  | DraftAttached
  | Scheduled
  | Blocked;

export class PlacementDraftScheduleClaimLost extends Error {
  constructor() {
    super('Placement draft and schedule claim is no longer live.');
  }
}

export async function claimPlacementDraftSchedule(
  prisma: Prisma.TransactionClient,
  workerOwner: string,
  leaseMs: number,
): Promise<PlacementDraftScheduleClaim | null> {
  if (!workerOwner || !Number.isSafeInteger(leaseMs) || leaseMs <= 0)
    throw new RangeError(
      'A named worker and positive integer lease are required.',
    );
  const owner = `${workerOwner}:${randomUUID()}`;
  const [claim] = await prisma.$queryRaw<PlacementDraftScheduleClaim[]>`
    WITH candidate AS MATERIALIZED (
      SELECT id FROM "TelegramAdSalePlacementDraftScheduleOperation"
      WHERE "dueAt" <= (statement_timestamp() AT TIME ZONE 'UTC')
        AND phase IN ('DRAFT', 'SCHEDULE')
      ORDER BY "bookedAt", "dueAt", id
      LIMIT 1 FOR UPDATE SKIP LOCKED
    ), clock AS MATERIALIZED (
      SELECT id, clock_timestamp() AT TIME ZONE 'UTC' AS now FROM candidate
    )
    UPDATE "TelegramAdSalePlacementDraftScheduleOperation" AS operation
    SET owner = ${owner},
        "dueAt" = clock.now + (${leaseMs}::double precision * INTERVAL '1 millisecond'),
        attempts = operation.attempts + 1,
        "updatedAt" = clock.now
    FROM clock WHERE operation.id = clock.id
    RETURNING operation.id, "workspaceId", "actorUserId", "clientCommandId",
      "telegramAdSaleId", "telegramAdSalePlacementId", "telegramChannelId",
      "bookedAt", "nativeDispatchStartedAt", "expectedUpdatedAt", "telegramAdProductId", timezone,
      "topDurationMinutesSnapshot", "feedDurationHoursSnapshot",
      "deleteAfterHoursSnapshot", "isPermanentSnapshot", draft, "managedPostId",
      "attachedPlacementUpdatedAt", "attachedPostUpdatedAt",
      "attachedPostContentHash", phase, "dueAt", owner, attempts, "errorCode"
  `;
  return claim ?? null;
}

export async function assertLivePlacementDraftSchedule(
  tx: Prisma.TransactionClient,
  {
    id,
    workspaceId,
    actorUserId,
    telegramAdSaleId,
    telegramAdSalePlacementId,
    owner,
    phase,
  }: PlacementDraftScheduleLease,
): Promise<Date> {
  const [clock] = await tx.$queryRaw<{ dueAt: Date; now: Date }[]>`
    WITH locked AS MATERIALIZED (
      SELECT "dueAt" FROM "TelegramAdSalePlacementDraftScheduleOperation"
      WHERE id=${id}::uuid AND "workspaceId"=${workspaceId} AND "actorUserId"=${actorUserId}
        AND "telegramAdSaleId"=${telegramAdSaleId}
        AND "telegramAdSalePlacementId"=${telegramAdSalePlacementId}
        AND owner=${owner} AND phase=${phase}::"TelegramAdSalePlacementDraftSchedulePhase"
      FOR UPDATE SKIP LOCKED
    )
    SELECT "dueAt", clock_timestamp() AT TIME ZONE 'UTC' AS now FROM locked
  `;
  if (!clock || clock.dueAt <= clock.now)
    throw new PlacementDraftScheduleClaimLost();
  return clock.now;
}

export async function advancePlacementDraftSchedule(
  tx: Prisma.TransactionClient,
  lease: PlacementDraftScheduleLease,
  outcome: PlacementDraftScheduleOutcome,
): Promise<void> {
  const attached = 'managedPostId' in outcome;
  const retry = 'delayMs' in outcome;
  if (
    (attached && lease.phase !== 'DRAFT') ||
    (retry &&
      (lease.phase !== outcome.phase ||
        !Number.isSafeInteger(outcome.delayMs) ||
        outcome.delayMs < 0)) ||
    ((outcome.phase === 'VERIFY' || outcome.phase === 'SCHEDULED') &&
      lease.phase !== 'SCHEDULE')
  )
    throw new TypeError('Invalid placement draft and schedule transition.');

  const now = await assertLivePlacementDraftSchedule(tx, lease);
  const { count } =
    await tx.telegramAdSalePlacementDraftScheduleOperation.updateMany({
      where: {
        ...operationAddress(lease),
        owner: lease.owner,
        phase: lease.phase,
        dueAt: { gt: now },
      },
      data: {
        phase: outcome.phase,
        ...(attached && {
          managedPostId: outcome.managedPostId,
          attachedPlacementUpdatedAt: outcome.attachedPlacementUpdatedAt,
          attachedPostUpdatedAt: outcome.attachedPostUpdatedAt,
          attachedPostContentHash: outcome.attachedPostContentHash,
          attempts: 0,
        }),
        ...(outcome.phase === 'SCHEDULED' && {
          resultPlacementUpdatedAt: outcome.resultPlacementUpdatedAt,
          resultPostUpdatedAt: outcome.resultPostUpdatedAt,
        }),
        ...(outcome.phase !== 'DRAFT' && { draft: Prisma.DbNull }),
        dueAt:
          attached || retry
            ? new Date(now.getTime() + (retry ? outcome.delayMs : 0))
            : null,
        owner: null,
        errorCode: 'errorCode' in outcome ? (outcome.errorCode ?? null) : null,
        updatedAt: now,
      },
    });
  if (count !== 1) throw new PlacementDraftScheduleClaimLost();
}

/** Use only in the same transaction that verifies and projects the original
 * accepted schedule/publication. A VERIFY row has no dispatchable lease. */
export async function settleVerifiedPlacementDraftSchedule(
  tx: Prisma.TransactionClient,
  address: OperationAddress & { managedPostId: string; updatedAt: Date },
  result: ScheduleResult,
): Promise<void> {
  const count = await tx.$executeRaw`
    WITH candidate AS MATERIALIZED (
      SELECT id FROM "TelegramAdSalePlacementDraftScheduleOperation"
      WHERE id=${address.id}::uuid AND "workspaceId"=${address.workspaceId}
        AND "actorUserId"=${address.actorUserId} AND "telegramAdSaleId"=${address.telegramAdSaleId}
        AND "telegramAdSalePlacementId"=${address.telegramAdSalePlacementId}
        AND "managedPostId"=${address.managedPostId}
        AND "updatedAt"=(${address.updatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND phase='VERIFY' AND owner IS NULL AND "dueAt" IS NULL
      FOR UPDATE SKIP LOCKED
    )
    UPDATE "TelegramAdSalePlacementDraftScheduleOperation" AS operation
    SET phase='SCHEDULED', "errorCode"=NULL,
      "resultPlacementUpdatedAt"=(${result.resultPlacementUpdatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC'),
      "resultPostUpdatedAt"=(${result.resultPostUpdatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC'),
      "updatedAt"=clock_timestamp() AT TIME ZONE 'UTC'
    FROM candidate WHERE operation.id=candidate.id
  `;
  if (count !== 1) throw new PlacementDraftScheduleClaimLost();
}

export async function findNextPlacementDraftScheduleDueAt(
  prisma: Prisma.TransactionClient,
): Promise<DbDueSample | null> {
  const [next] = await prisma.$queryRaw<DbDueSample[]>`
    SELECT "dueAt", clock_timestamp() AT TIME ZONE 'UTC' AS "dbNow" FROM "TelegramAdSalePlacementDraftScheduleOperation"
    WHERE "dueAt" IS NOT NULL AND phase IN ('DRAFT', 'SCHEDULE')
    ORDER BY "dueAt", "bookedAt", id LIMIT 1
  `;
  return next ?? null;
}
