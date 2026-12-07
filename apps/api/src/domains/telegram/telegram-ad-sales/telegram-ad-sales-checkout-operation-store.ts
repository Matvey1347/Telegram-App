import type { DbDueSample } from '../../../common/db-due-sample';
import { randomUUID } from 'node:crypto';
import {
  Prisma,
  type TelegramAdSaleCheckoutOperation as CheckoutOperation,
  type TelegramAdSaleCheckoutStage as CheckoutStage,
} from '@prisma/client';

type CheckoutCommandScope = Pick<
  CheckoutOperation,
  'workspaceId' | 'actorUserId' | 'clientCommandId'
>;
type CheckoutOperationInput = CheckoutCommandScope &
  Pick<
    CheckoutOperation,
    'requestFingerprint' | 'telegramAdSaleId' | 'financeSkipped'
  > & {
    stages: readonly (Pick<
      CheckoutStage,
      'ordinal' | 'telegramAdSalePlacementId' | 'telegramChannelId' | 'bookedAt'
    > & { draft: Prisma.InputJsonObject })[];
  };
type CheckoutStageActivePhase = 'DRAFT' | 'SCHEDULE';

export type CheckoutStageClaim = Pick<
  CheckoutOperation,
  'workspaceId' | 'actorUserId' | 'telegramAdSaleId'
> &
  Pick<
    CheckoutStage,
    | 'id'
    | 'operationId'
    | 'ordinal'
    | 'telegramAdSalePlacementId'
    | 'telegramChannelId'
    | 'bookedAt'
    | 'draft'
    | 'managedPostId'
    | 'attempts'
    | 'errorCode'
  > & { phase: CheckoutStageActivePhase; dueAt: Date; owner: string };
export type CheckoutStageLease = Pick<
  CheckoutStageClaim,
  'id' | 'owner' | 'phase'
>;
type CheckoutStageOutcome = {
  phase: CheckoutStage['phase'];
  managedPostId?: string;
  delayMs?: number;
  errorCode?: string | null;
};

export class CheckoutStageClaimLost extends Error {}

export async function persistCheckoutOperation(
  tx: Prisma.TransactionClient,
  { stages, ...operation }: CheckoutOperationInput,
) {
  const { id, createdAt } = await tx.telegramAdSaleCheckoutOperation.create({
    data: operation,
    select: { id: true, createdAt: true },
  });
  if (stages.length) {
    await tx.telegramAdSaleCheckoutStage.createMany({
      data: stages.map((stage) => ({
        ...stage,
        operationId: id,
        dueAt: createdAt,
        createdAt,
        updatedAt: createdAt,
      })),
    });
  }
  return { id };
}

export function findCheckoutOperationForCommand(
  prisma: Prisma.TransactionClient,
  scope: CheckoutCommandScope,
) {
  return prisma.telegramAdSaleCheckoutOperation.findUnique({
    where: { workspaceId_actorUserId_clientCommandId: scope },
    select: {
      id: true,
      telegramAdSaleId: true,
      requestFingerprint: true,
      financeSkipped: true,
      createdAt: true,
    },
  });
}

export async function claimCheckoutScheduledConfirmation(
  prisma: Prisma.TransactionClient,
  { id, workspaceId }: Pick<CheckoutOperation, 'id' | 'workspaceId'>,
): Promise<boolean> {
  const { count } = await prisma.telegramAdSaleCheckoutOperation.updateMany({
    where: {
      id,
      workspaceId,
      scheduledConfirmationStartedAt: null,
      stages: { some: { phase: 'SCHEDULED' }, every: { phase: 'SCHEDULED' } },
    },
    data: { scheduledConfirmationStartedAt: new Date() },
  });
  return count === 1;
}

export async function claimCheckoutStage(
  prisma: Prisma.TransactionClient,
  workerOwner: string,
  leaseMs: number,
): Promise<CheckoutStageClaim | null> {
  if (!Number.isSafeInteger(leaseMs) || leaseMs <= 0) {
    throw new RangeError('Checkout stage lease must be a positive integer');
  }
  const owner = `${workerOwner}:${randomUUID()}`;
  const [stage] = await prisma.$queryRaw<CheckoutStageClaim[]>`
    WITH candidate AS MATERIALIZED (
      SELECT "id" FROM "TelegramAdSaleCheckoutStage"
      WHERE "dueAt" <= (statement_timestamp() AT TIME ZONE 'UTC')
      ORDER BY "bookedAt", "dueAt", "id"
      LIMIT 1 FOR UPDATE SKIP LOCKED
    ), clock AS MATERIALIZED (
      SELECT "id", (clock_timestamp() AT TIME ZONE 'UTC') AS now
      FROM candidate
    )
    UPDATE "TelegramAdSaleCheckoutStage" AS stage
    SET "owner" = ${owner},
        "dueAt" = clock.now + (${leaseMs}::double precision * INTERVAL '1 millisecond'),
        "attempts" = stage."attempts" + 1,
        "updatedAt" = clock.now
    FROM clock, "TelegramAdSaleCheckoutOperation" AS operation
    WHERE stage."id" = clock."id" AND operation."id" = stage."operationId"
    RETURNING stage."id", stage."operationId", stage."ordinal",
      stage."telegramAdSalePlacementId", stage."telegramChannelId",
      stage."bookedAt", stage."draft", stage."managedPostId", stage."phase",
      stage."dueAt", stage."owner", stage."attempts", stage."errorCode",
      operation."workspaceId", operation."actorUserId", operation."telegramAdSaleId"
  `;
  return stage ?? null;
}

export async function assertLiveCheckoutStage(
  tx: Prisma.TransactionClient,
  claim: CheckoutStageLease,
): Promise<Date> {
  const [stage] = await tx.$queryRaw<{ dueAt: Date; now: Date }[]>`
    WITH locked AS MATERIALIZED (
      SELECT "dueAt" FROM "TelegramAdSaleCheckoutStage"
      WHERE "id" = ${claim.id}::uuid
        AND "owner" = ${claim.owner}
        AND "phase" = ${claim.phase}::"TelegramAdSaleCheckoutStagePhase"
      FOR UPDATE
    )
    SELECT "dueAt", (clock_timestamp() AT TIME ZONE 'UTC') AS now
    FROM locked
  `;
  if (!stage || stage.dueAt <= stage.now) {
    throw new CheckoutStageClaimLost();
  }
  return stage.now;
}

export async function advanceCheckoutStage(
  tx: Prisma.TransactionClient,
  claim: CheckoutStageLease,
  { phase, managedPostId, delayMs = 0, errorCode = null }: CheckoutStageOutcome,
): Promise<void> {
  const draftAccepted = claim.phase === 'DRAFT' && phase === 'SCHEDULE';
  if (
    (claim.phase === 'DRAFT' &&
      (phase === 'SCHEDULED' || phase === 'VERIFY')) ||
    (claim.phase === 'SCHEDULE' && phase === 'DRAFT') ||
    (draftAccepted ? !managedPostId : managedPostId !== undefined)
  ) {
    throw new TypeError('Invalid checkout stage transition');
  }
  const active = phase === 'DRAFT' || phase === 'SCHEDULE';
  if (!Number.isSafeInteger(delayMs) || delayMs < 0 || (!active && delayMs)) {
    throw new RangeError('Invalid checkout stage retry delay');
  }
  const now = await assertLiveCheckoutStage(tx, claim);
  const { count } = await tx.telegramAdSaleCheckoutStage.updateMany({
    where: {
      id: claim.id,
      owner: claim.owner,
      phase: claim.phase,
      dueAt: { gt: now },
    },
    data: {
      phase,
      ...(draftAccepted && { managedPostId, attempts: 0 }),
      ...(phase !== 'DRAFT' && { draft: Prisma.DbNull }),
      dueAt: active ? new Date(now.getTime() + delayMs) : null,
      owner: null,
      errorCode,
      updatedAt: now,
    },
  });
  if (count !== 1) throw new CheckoutStageClaimLost();
}

export async function findNextCheckoutStageDueAt(
  prisma: Prisma.TransactionClient,
): Promise<DbDueSample | null> {
  const [stage] = await prisma.$queryRaw<DbDueSample[]>`
    SELECT "dueAt", clock_timestamp() AT TIME ZONE 'UTC' AS "dbNow" FROM "TelegramAdSaleCheckoutStage"
    WHERE "dueAt" IS NOT NULL
    ORDER BY "dueAt", "bookedAt", "id" LIMIT 1
  `;
  return stage ?? null;
}
