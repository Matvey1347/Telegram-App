import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';

const leaseMs = 60_000;
const maxAttempts = 3;
const exhaustedCode = 'PRICE_BATCH_ATTEMPTS_EXHAUSTED';

export type PriceBatchClaim = {
  operationId: string;
  stageId: string;
  workspaceId: string;
  actorUserId: string;
  clientCommandId: string;
  telegramAdSaleId: string;
  requestHash: string;
  saleSnapshotHash: string;
  expectedSaleUpdatedAt: Date;
  currentSaleUpdatedAt: Date;
  ordinal: number;
  telegramAdSalePlacementId: string;
  telegramChannelId: string;
  expectedUpdatedAt: Date;
  targetSnapshotHash: string;
  agreedPrice: string;
  owner: string;
  dueAt: Date;
  attempts: number;
};

export class PriceBatchClaimLost extends Error {
  constructor() {
    super('Price batch stage claim is no longer live.');
  }
}

/** The first nonterminal ordinal controls the operation, even when its
 * lease or retry is in the future. This predicate can use the unique
 * (operationId, ordinal) index without loading the operation's stages. */
const firstPending = Prisma.sql`
  NOT EXISTS (
    SELECT 1 FROM "TelegramAdSalePriceBatchStage" earlier
    WHERE earlier."operationId"=stage."operationId"
      AND earlier.ordinal<stage.ordinal AND earlier.phase='PENDING'
  )
`;

export async function claimPriceBatchStage(
  db: Prisma.TransactionClient,
  workerOwner: string,
): Promise<PriceBatchClaim | null> {
  if (!workerOwner)
    throw new TypeError('A price batch worker owner is required.');
  const owner = `${workerOwner}:${randomUUID()}`;
  const [claim] = await db.$queryRaw<PriceBatchClaim[]>(Prisma.sql`
    WITH candidate AS MATERIALIZED (
      SELECT stage.id AS "stageId", operation.id AS "operationId",
        operation."workspaceId", operation."actorUserId", operation."clientCommandId",
        operation."telegramAdSaleId", operation."requestHash", operation."saleSnapshotHash",
        operation."expectedSaleUpdatedAt", operation."currentSaleUpdatedAt"
      FROM "TelegramAdSalePriceBatchStage" stage
      JOIN "TelegramAdSalePriceBatchOperation" operation ON operation.id=stage."operationId"
      WHERE operation."cancelledAt" IS NULL
        AND stage.phase='PENDING'
        AND stage."dueAt" <= (statement_timestamp() AT TIME ZONE 'UTC')
        AND ${firstPending}
      ORDER BY stage."dueAt", stage.id
      LIMIT 1 FOR UPDATE OF operation SKIP LOCKED
    ), locked AS MATERIALIZED (
      SELECT candidate.*, clock_timestamp() AT TIME ZONE 'UTC' AS now
      FROM candidate
      JOIN "TelegramAdSalePriceBatchStage" stage ON stage.id=candidate."stageId"
        AND stage."operationId"=candidate."operationId"
      WHERE stage.phase='PENDING'
        AND stage."dueAt" <= (statement_timestamp() AT TIME ZONE 'UTC')
        AND ${firstPending}
      FOR UPDATE OF stage SKIP LOCKED
    ), claimed AS (
      UPDATE "TelegramAdSalePriceBatchStage" stage
      SET phase=CASE WHEN stage.attempts<${maxAttempts} THEN stage.phase ELSE 'FAILED' END,
        owner=CASE WHEN stage.attempts<${maxAttempts} THEN ${owner} ELSE NULL END,
        "dueAt"=CASE WHEN stage.attempts<${maxAttempts}
          THEN locked.now + (${leaseMs}::double precision * INTERVAL '1 millisecond')
          ELSE NULL END,
        attempts=CASE WHEN stage.attempts<${maxAttempts} THEN stage.attempts+1 ELSE stage.attempts END,
        "errorCode"=CASE WHEN stage.attempts<${maxAttempts} THEN NULL ELSE ${exhaustedCode} END
      FROM locked WHERE stage.id=locked."stageId"
      RETURNING locked."operationId", locked."stageId", locked."workspaceId",
        locked."actorUserId", locked."clientCommandId", locked."telegramAdSaleId",
        locked."requestHash", locked."saleSnapshotHash", locked."expectedSaleUpdatedAt", locked."currentSaleUpdatedAt",
        stage.ordinal, stage."telegramAdSalePlacementId", stage."telegramChannelId",
        stage."expectedUpdatedAt", stage."targetSnapshotHash", stage."agreedPrice",
        stage.owner, stage."dueAt", stage.attempts
    )
    -- Expiry of the third attempt drains the row without handing out a fourth claim.
    SELECT * FROM claimed WHERE owner IS NOT NULL
  `);
  return claim ?? null;
}

export async function findNextPriceBatchWakeAt(
  db: Prisma.TransactionClient,
): Promise<Date | null> {
  const [row] = await db.$queryRaw<{ delayMs: number }[]>(Prisma.sql`
    SELECT GREATEST(0, CEIL(EXTRACT(EPOCH FROM
      (stage."dueAt" - (statement_timestamp() AT TIME ZONE 'UTC'))) * 1000))::double precision AS "delayMs"
    FROM "TelegramAdSalePriceBatchStage" stage
    JOIN "TelegramAdSalePriceBatchOperation" operation ON operation.id=stage."operationId"
    WHERE operation."cancelledAt" IS NULL AND stage.phase='PENDING'
      AND stage."dueAt" IS NOT NULL AND ${firstPending}
    ORDER BY stage."dueAt", stage.id LIMIT 1
  `);
  return row ? new Date(Date.now() + row.delayMs) : null;
}

/** Always lock the parent first, then the exact owned stage. The caller must
 * hold this transaction across its local price mutation and receipt commit. */
export async function assertLivePriceBatchClaim(
  tx: Prisma.TransactionClient,
  claim: PriceBatchClaim,
): Promise<Date> {
  const [operation] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "TelegramAdSalePriceBatchOperation"
    WHERE id=${claim.operationId}::uuid AND "workspaceId"=${claim.workspaceId}
      AND "actorUserId"=${claim.actorUserId} AND "clientCommandId"=${claim.clientCommandId}::uuid
      AND "telegramAdSaleId"=${claim.telegramAdSaleId} AND "requestHash"=${claim.requestHash}
      AND "saleSnapshotHash"=${claim.saleSnapshotHash}
      AND "expectedSaleUpdatedAt"=(${claim.expectedSaleUpdatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
      AND "currentSaleUpdatedAt"=(${claim.currentSaleUpdatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
      AND "cancelledAt" IS NULL
    FOR UPDATE SKIP LOCKED
  `;
  if (!operation) throw new PriceBatchClaimLost();
  const [clock] = await tx.$queryRaw<{ dueAt: Date; now: Date }[]>(Prisma.sql`
    WITH locked AS MATERIALIZED (
      SELECT stage."dueAt" FROM "TelegramAdSalePriceBatchStage" stage
      WHERE stage.id=${claim.stageId}::uuid AND stage."operationId"=${claim.operationId}::uuid
        AND stage.ordinal=${claim.ordinal}
        AND stage."telegramAdSalePlacementId"=${claim.telegramAdSalePlacementId}
        AND stage."telegramChannelId"=${claim.telegramChannelId}
        AND stage."expectedUpdatedAt"=(${claim.expectedUpdatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND stage."targetSnapshotHash"=${claim.targetSnapshotHash}
        AND stage."agreedPrice"=${claim.agreedPrice}
        AND stage.phase='PENDING' AND stage.owner=${claim.owner} AND stage.attempts=${claim.attempts}
        AND stage."dueAt"=(${claim.dueAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND ${firstPending}
      FOR UPDATE OF stage SKIP LOCKED
    )
    SELECT "dueAt", clock_timestamp() AT TIME ZONE 'UTC' AS now FROM locked
  `);
  if (!clock || clock.dueAt <= clock.now) throw new PriceBatchClaimLost();
  return clock.now;
}

export async function completePriceBatchStage(
  tx: Prisma.TransactionClient,
  claim: PriceBatchClaim,
  resultUpdatedAt: Date,
  newSaleUpdatedAt: Date,
): Promise<void> {
  if (
    resultUpdatedAt <= claim.expectedUpdatedAt ||
    newSaleUpdatedAt <= claim.currentSaleUpdatedAt
  )
    throw new TypeError(
      'A price batch result cannot regress its accepted revisions.',
    );
  await assertLivePriceBatchClaim(tx, claim);
  const parentCount = await tx.$executeRaw`
    UPDATE "TelegramAdSalePriceBatchOperation"
    SET "currentSaleUpdatedAt"=(${newSaleUpdatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
    WHERE id=${claim.operationId}::uuid AND "workspaceId"=${claim.workspaceId}
      AND "currentSaleUpdatedAt"=(${claim.currentSaleUpdatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
      AND "cancelledAt" IS NULL
  `;
  const stageCount = await tx.$executeRaw`
    UPDATE "TelegramAdSalePriceBatchStage"
    SET phase='SUCCESS', owner=NULL, "dueAt"=NULL, "errorCode"=NULL,
      "resultUpdatedAt"=(${resultUpdatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
    WHERE id=${claim.stageId}::uuid AND "operationId"=${claim.operationId}::uuid
      AND phase='PENDING' AND owner=${claim.owner}
      AND attempts=${claim.attempts}
      AND "dueAt"=(${claim.dueAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
  `;
  if (parentCount !== 1 || stageCount !== 1) throw new PriceBatchClaimLost();
}

export async function failPriceBatchClaim(
  tx: Prisma.TransactionClient,
  claim: PriceBatchClaim,
  errorCode: string,
  retryable: boolean,
): Promise<boolean> {
  const safeCode = /^[A-Z][A-Z0-9_]{0,63}$/.test(errorCode)
    ? errorCode
    : 'PRICE_BATCH_STAGE_FAILED';
  let now: Date;
  try {
    now = await assertLivePriceBatchClaim(tx, claim);
  } catch (error) {
    if (error instanceof PriceBatchClaimLost) return false;
    throw error;
  }
  const retry = retryable && claim.attempts < maxAttempts;
  const retryAt = retry
    ? new Date(now.getTime() + (claim.attempts === 1 ? 2_000 : 5_000))
    : null;
  const count = await tx.$executeRaw`
    UPDATE "TelegramAdSalePriceBatchStage"
    SET phase=CASE WHEN ${retry} THEN phase ELSE 'FAILED' END,
      owner=NULL, "dueAt"=(${retryAt?.toISOString() ?? null}::timestamptz AT TIME ZONE 'UTC'),
      "errorCode"=${retry ? null : safeCode}
    WHERE id=${claim.stageId}::uuid AND "operationId"=${claim.operationId}::uuid
      AND phase='PENDING' AND owner=${claim.owner}
      AND attempts=${claim.attempts}
      AND "dueAt"=(${claim.dueAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
  `;
  return count === 1;
}

/** Cancellation serializes with a short local effect using the same
 * parent-first lock order. Completed stage receipts are immutable. */
export async function cancelPriceBatchOperation(
  tx: Prisma.TransactionClient,
  scope: {
    id: string;
    workspaceId: string;
    actorUserId: string;
    saleId: string;
  },
): Promise<boolean> {
  const [operation] = await tx.$queryRaw<{ cancelledAt: Date | null }[]>`
    SELECT "cancelledAt" FROM "TelegramAdSalePriceBatchOperation"
    WHERE id=${scope.id}::uuid AND "workspaceId"=${scope.workspaceId}
      AND "actorUserId"=${scope.actorUserId} AND "telegramAdSaleId"=${scope.saleId}
    FOR UPDATE NOWAIT
  `;
  if (!operation) return false;
  if (operation.cancelledAt) return true;
  const stages = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "TelegramAdSalePriceBatchStage"
    WHERE "operationId"=${scope.id}::uuid AND phase='PENDING'
    ORDER BY ordinal FOR UPDATE NOWAIT
  `;
  if (!stages.length) return false;
  const count = await tx.$executeRaw`
    UPDATE "TelegramAdSalePriceBatchStage"
    SET phase='CANCELLED', owner=NULL, "dueAt"=NULL, "errorCode"=NULL
    WHERE "operationId"=${scope.id}::uuid AND phase='PENDING'
  `;
  if (count !== stages.length) throw new PriceBatchClaimLost();
  const parentCount = await tx.$executeRaw`
    UPDATE "TelegramAdSalePriceBatchOperation"
    SET "cancelledAt"=clock_timestamp() AT TIME ZONE 'UTC'
    WHERE id=${scope.id}::uuid AND "workspaceId"=${scope.workspaceId} AND "cancelledAt" IS NULL
  `;
  if (parentCount !== 1) throw new PriceBatchClaimLost();
  return true;
}
