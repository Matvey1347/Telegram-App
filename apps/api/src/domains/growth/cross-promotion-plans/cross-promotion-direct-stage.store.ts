import type { DbDueSample } from '../../../common/db-due-sample';
import { legacyPromotionMutationContext } from './cross-promotion-legacy-mutation-context';
import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type {
  CrossPromotionDirectOperation,
  CrossPromotionDirectStage,
  Prisma,
} from '@prisma/client';

type ActivePhase = 'DRAFT' | 'SCHEDULE';

export type DirectStageClaim = Pick<
  CrossPromotionDirectOperation,
  'workspaceId' | 'actorUserId' | 'planId'
> &
  Pick<
    CrossPromotionDirectStage,
    | 'id'
    | 'operationId'
    | 'ordinal'
    | 'publicationId'
    | 'telegramChannelId'
    | 'bookedAt'
    | 'managedPostId'
    | 'draftFingerprint'
    | 'attempts'
    | 'errorCode'
  > & { phase: ActivePhase; dueAt: Date; owner: string };

export type DirectStageLease = Pick<DirectStageClaim, 'id' | 'owner' | 'phase'>;

export type DirectStageOutcome = {
  phase: CrossPromotionDirectStage['phase'];
  managedPostId?: string;
  draftFingerprint?: string;
  delayMs?: number;
  preserveAttempt?: boolean;
  errorCode?: string | null;
};

export class DirectStageClaimLost extends Error {}

export async function assertLegacyDirectSchedulingAllowed(
  prisma: Prisma.TransactionClient,
  workspaceId: string,
  planId: string,
  intent: 'resume' | 'change' = 'change',
) {
  const mutation = await prisma.crossPromotionLegacyMutation?.findFirst({
    where: { workspaceId, planId, status: { in: ['RUNNING', 'UNKNOWN'] } },
    select: { id: true, status: true },
  });
  const context = legacyPromotionMutationContext.getStore();
  if (
    mutation &&
    (mutation.status !== 'RUNNING' ||
      context?.id !== mutation.id ||
      context.workspaceId !== workspaceId ||
      context.planId !== planId)
  )
    throw new ConflictException(
      'A promotion mutation is awaiting confirmation.',
    );
  const reschedule =
    await prisma.crossPromotionNativeRescheduleOperation?.findFirst({
      where: {
        workspaceId,
        planId,
        stages: { some: { status: { in: ['PENDING', 'RUNNING', 'UNKNOWN'] } } },
      },
      select: { id: true },
    });
  if (reschedule)
    throw new ConflictException(
      'Open the pending promotion reschedule before changing these placements.',
    );
  const operation = await prisma.crossPromotionDirectOperation.findFirst({
    where: {
      workspaceId,
      planId,
      ...(intent === 'change'
        ? {
            stages: {
              some: { phase: { in: ['DRAFT', 'SCHEDULE', 'VERIFY'] } },
            },
          }
        : {}),
    },
    select: { id: true },
  });
  if (operation) {
    throw new ConflictException(
      'Open the Direct promotion scheduling operation before changing these placements.',
    );
  }
}

export async function claimDirectStage(
  prisma: Prisma.TransactionClient,
  workerOwner: string,
  leaseMs: number,
): Promise<DirectStageClaim | null> {
  if (!Number.isSafeInteger(leaseMs) || leaseMs <= 0) {
    throw new RangeError('Direct VP stage lease must be a positive integer');
  }
  const owner = `${workerOwner}:${randomUUID()}`;
  const [stage] = await prisma.$queryRaw<DirectStageClaim[]>`
    WITH candidate AS MATERIALIZED (
      SELECT "id" FROM "CrossPromotionDirectStage"
      WHERE "dueAt" <= (statement_timestamp() AT TIME ZONE 'UTC')
      ORDER BY "bookedAt", "dueAt", "id"
      LIMIT 1 FOR UPDATE SKIP LOCKED
    ), clock AS MATERIALIZED (
      SELECT "id", (clock_timestamp() AT TIME ZONE 'UTC') AS now
      FROM candidate
    )
    UPDATE "CrossPromotionDirectStage" AS stage
    SET "owner" = ${owner},
        "dueAt" = clock.now + (${leaseMs}::double precision * INTERVAL '1 millisecond'),
        "attempts" = stage."attempts" + 1,
        "updatedAt" = clock.now
    FROM clock, "CrossPromotionDirectOperation" AS operation
    WHERE stage."id" = clock."id" AND operation."id" = stage."operationId"
    RETURNING stage."id", stage."operationId", stage."ordinal", stage."publicationId",
      stage."telegramChannelId", stage."bookedAt", stage."managedPostId", stage."draftFingerprint", stage."phase",
      stage."dueAt", stage."owner", stage."attempts", stage."errorCode",
      operation."workspaceId", operation."actorUserId", operation."planId"
  `;
  return stage ?? null;
}

export async function findNextDirectStageDueAt(
  prisma: Prisma.TransactionClient,
): Promise<DbDueSample | null> {
  const [stage] = await prisma.$queryRaw<DbDueSample[]>`
    SELECT "dueAt", clock_timestamp() AT TIME ZONE 'UTC' AS "dbNow" FROM "CrossPromotionDirectStage"
    WHERE "dueAt" IS NOT NULL
    ORDER BY "dueAt", "bookedAt", "id" LIMIT 1
  `;
  return stage ?? null;
}

export async function assertLiveDirectStage(
  tx: Prisma.TransactionClient,
  claim: DirectStageLease,
): Promise<Date> {
  const [stage] = await tx.$queryRaw<{ now: Date }[]>`
    WITH locked AS MATERIALIZED (
      SELECT "dueAt" FROM "CrossPromotionDirectStage"
      WHERE "id" = ${claim.id}::uuid
        AND "owner" = ${claim.owner}
        AND "phase" = ${claim.phase}::"CrossPromotionDirectStagePhase"
      FOR UPDATE
    ), clock AS MATERIALIZED (
      SELECT "dueAt", (clock_timestamp() AT TIME ZONE 'UTC') AS now
      FROM locked
    )
    SELECT now FROM clock WHERE "dueAt" > now
  `;
  if (!stage) throw new DirectStageClaimLost();
  return stage.now;
}

export async function advanceDirectStage(
  tx: Prisma.TransactionClient,
  claim: DirectStageLease,
  {
    phase,
    managedPostId,
    draftFingerprint,
    delayMs = 0,
    preserveAttempt = false,
    errorCode = null,
  }: DirectStageOutcome,
): Promise<void> {
  const draftAccepted = claim.phase === 'DRAFT' && phase === 'SCHEDULE';
  if (
    (claim.phase === 'DRAFT' &&
      (phase === 'SCHEDULED' || phase === 'VERIFY')) ||
    (claim.phase === 'SCHEDULE' && phase === 'DRAFT') ||
    (draftAccepted
      ? !managedPostId
      : managedPostId !== undefined || draftFingerprint !== undefined) ||
    (preserveAttempt && phase !== claim.phase)
  ) {
    throw new TypeError('Invalid Direct VP stage transition');
  }
  const active = phase === 'DRAFT' || phase === 'SCHEDULE';
  if (!Number.isSafeInteger(delayMs) || delayMs < 0 || (!active && delayMs)) {
    throw new RangeError('Invalid Direct VP stage retry delay');
  }
  const now = await assertLiveDirectStage(tx, claim);
  const { count } = await tx.crossPromotionDirectStage.updateMany({
    where: {
      id: claim.id,
      owner: claim.owner,
      phase: claim.phase,
      dueAt: { gt: now },
    },
    data: {
      phase,
      ...(draftAccepted && { managedPostId, draftFingerprint, attempts: 0 }),
      ...(preserveAttempt && { attempts: { decrement: 1 } }),
      dueAt: active ? new Date(now.getTime() + delayMs) : null,
      owner: null,
      errorCode,
      updatedAt: now,
    },
  });
  if (count !== 1) throw new DirectStageClaimLost();
}
