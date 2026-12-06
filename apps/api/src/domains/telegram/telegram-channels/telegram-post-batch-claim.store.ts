import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';

export type ClaimedPostBatchStatus = 'PUBLISHING' | 'DELETING';

/** Claim only when an actual bounded worker is about to start. A unique token
 * and the PostgreSQL clock, not the queued process timestamp, own the attempt. */
export async function claimPostBatchDelivery(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  id: string,
  status: ClaimedPostBatchStatus,
) {
  const owner = randomUUID();
  const leaseMs = status === 'PUBLISHING' ? 60_000 : 5 * 60_000;
  const eligible =
    status === 'PUBLISHING'
      ? Prisma.sql`"scheduledAt" <= (clock_timestamp() AT TIME ZONE 'UTC') AND (
        ("status" IN ('SCHEDULED','FAILED') AND "nextAttemptAt" <= (clock_timestamp() AT TIME ZONE 'UTC'))
        OR ("status" = 'PUBLISHING' AND "claimExpiresAt" <= (clock_timestamp() AT TIME ZONE 'UTC')))`
      : Prisma.sql`"deleteAt" <= (clock_timestamp() AT TIME ZONE 'UTC') AND (
        "status" = 'PUBLISHED' OR ("status" = 'DELETE_FAILED' AND "nextAttemptAt" <= (clock_timestamp() AT TIME ZONE 'UTC'))
        OR ("status" = 'DELETING' AND "claimExpiresAt" <= (clock_timestamp() AT TIME ZONE 'UTC')))`;
  const [claimed] = await db.$queryRaw<
    Array<{ id: string; claimOwner: string }>
  >(Prisma.sql`
    WITH candidate AS MATERIALIZED (
      SELECT "id" FROM "TelegramPostBatchDelivery" WHERE "id" = ${id} AND ${eligible}
        AND EXISTS (SELECT 1 FROM "TelegramPostBatch" batch WHERE batch.id = "TelegramPostBatchDelivery"."batchId" AND batch."workspaceId" = "TelegramPostBatchDelivery"."workspaceId" AND batch.status = 'ACTIVE')
      FOR UPDATE SKIP LOCKED
    ), clock AS MATERIALIZED (
      SELECT "id", date_trunc('milliseconds', clock_timestamp() AT TIME ZONE 'UTC') AS now FROM candidate
    )
    UPDATE "TelegramPostBatchDelivery" AS delivery
    SET "status" = ${status}::"TelegramPostBatchDeliveryStatus", "claimOwner" = ${owner},
      "claimExpiresAt" = clock.now + (${leaseMs}::double precision * INTERVAL '1 millisecond'), "lastAttemptAt" = clock.now,
      "attemptCount" = delivery."attemptCount" + 1, "lastError" = NULL, "updatedAt" = clock.now
    FROM clock WHERE delivery.id = clock.id
    RETURNING delivery.id, delivery."claimOwner"
  `);
  return claimed ?? null;
}
