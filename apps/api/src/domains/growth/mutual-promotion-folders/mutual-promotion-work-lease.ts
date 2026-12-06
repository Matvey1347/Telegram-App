import { randomUUID } from 'node:crypto';
import type { MutualPromotionWorkItem, Prisma } from '@prisma/client';

export class MutualPromotionWorkLeaseLost extends Error {
  constructor() {
    super('Folder promotion work lease was lost');
  }
}

export type MutualPromotionWorkFence = (
  tx: Prisma.TransactionClient,
) => Promise<void>;

/** Check the database clock after locking, not the worker's dispatch time. */
export async function assertMutualPromotionWorkLease(
  tx: Prisma.TransactionClient,
  work: Pick<
    MutualPromotionWorkItem,
    'id' | 'workspaceId' | 'leaseOwner' | 'claimedAt' | 'leaseExpiresAt'
  >,
) {
  if (!work.leaseOwner || !work.claimedAt || !work.leaseExpiresAt)
    throw new MutualPromotionWorkLeaseLost();
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "MutualPromotionWorkItem"
    WHERE "id" = ${work.id} AND "workspaceId" = ${work.workspaceId}
    FOR UPDATE
  `;
  if (!locked) throw new MutualPromotionWorkLeaseLost();
  const [lease] = await tx.$queryRaw<{ valid: boolean }[]>`
    SELECT ("status" = 'PROCESSING' AND "leaseOwner" = ${work.leaseOwner}
      AND "claimedAt" = ${work.claimedAt}
      AND "leaseExpiresAt" = ${work.leaseExpiresAt}
      AND "leaseExpiresAt" > clock_timestamp() AT TIME ZONE 'UTC') AS valid
    FROM "MutualPromotionWorkItem" WHERE "id" = ${work.id}
  `;
  if (!lease?.valid) throw new MutualPromotionWorkLeaseLost();
}

/** The legacy timestamp pair remains part of the identity during rolling rollout. */
export async function claimMutualPromotionWork(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  id: string,
  now: Date,
): Promise<MutualPromotionWorkItem | null> {
  const owner = randomUUID();
  const [claim] = await db.$queryRaw<MutualPromotionWorkItem[]>`
    WITH candidate AS MATERIALIZED (
      SELECT "id" FROM "MutualPromotionWorkItem"
      WHERE "id" = ${id} AND (
        ("status" IN ('PENDING', 'RETRY') AND "nextAttemptAt" <= ${now}) OR
        ("status" = 'PROCESSING' AND "leaseExpiresAt" <= clock_timestamp() AT TIME ZONE 'UTC')
      ) FOR UPDATE SKIP LOCKED
    ), clock AS MATERIALIZED (
      SELECT "id", date_trunc('milliseconds', clock_timestamp() AT TIME ZONE 'UTC') AS now
      FROM candidate
    )
    UPDATE "MutualPromotionWorkItem" AS work
    SET "status" = 'PROCESSING', "claimedAt" = clock.now,
        "leaseExpiresAt" = clock.now + interval '15 minutes',
        "leaseOwner" = ${owner}, "attemptCount" = work."attemptCount" + 1,
        "updatedAt" = clock.now
    FROM clock WHERE work."id" = clock."id"
    RETURNING work.*
  `;
  return claim ?? null;
}
