import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/** Check the actual database clock only after locking the job row.
 * The lock persists until the encompassing effect transaction commits.
 */
export async function assertLeadHistoryLease(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  actorUserId: string,
  claim: { sourceId: string; token: string; bindingKey?: string | null },
) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    WITH locked AS MATERIALIZED (
      SELECT id, "actorUserId", "leaseToken", "leaseUntil", "bindingKey", status
      FROM "TelegramLeadHistoryJob"
      WHERE "workspaceId"=${workspaceId} AND "sourceId"=${claim.sourceId}
      FOR UPDATE
    )
    SELECT id FROM locked
    WHERE "actorUserId"=${actorUserId} AND "leaseToken"=${claim.token}
      AND "bindingKey"=${claim.bindingKey ?? null}
      AND "leaseUntil" > (clock_timestamp() AT TIME ZONE 'UTC')
      AND status IN ('RUNNING_FENCED', 'PAUSING_FENCED')
  `);
  if (!rows.length) throw new ConflictException('LEAD_HISTORY_LEASE_LOST');
}

/** Serialize claim/renewal/settlement with any in-flight effect for this job. */
export async function lockLeadHistoryClock(
  tx: Prisma.TransactionClient,
  identity: { workspaceId: string; sourceId: string },
): Promise<Date | null> {
  const rows = await tx.$queryRaw<Array<{ now: Date }>>(Prisma.sql`
    WITH locked AS MATERIALIZED (
      SELECT id FROM "TelegramLeadHistoryJob"
      WHERE "workspaceId"=${identity.workspaceId} AND "sourceId"=${identity.sourceId}
      FOR UPDATE
    )
    SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now FROM locked
  `);
  return rows[0]?.now ?? null;
}

const transientPrisma = new Set([
  'P1001',
  'P1002',
  'P1008',
  'P1017',
  'P2024',
  'P2028',
  'P2034',
]);
const transientSql = new Set([
  '40001',
  '40P01',
  '08000',
  '08003',
  '08006',
  '57P01',
]);

export function isRetryableLeadHistoryDbError(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError)
    return (
      transientPrisma.has(error.code) ||
      (error.code === 'P2010' &&
        typeof error.meta?.code === 'string' &&
        transientSql.has(error.meta.code))
    );
  if (error instanceof Prisma.PrismaClientInitializationError)
    return transientPrisma.has(error.errorCode ?? '');
  return false;
}
