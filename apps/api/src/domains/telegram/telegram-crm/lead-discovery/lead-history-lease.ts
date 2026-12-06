import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/** Check the actual database clock only after locking the job row.
 * The lock persists until the encompassing effect transaction commits.
 */
export async function assertLeadHistoryLease(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  actorUserId: string,
  claim: { sourceId: string; token: string },
) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    WITH locked AS MATERIALIZED (
      SELECT id, "actorUserId", "leaseToken", "leaseUntil", status
      FROM "TelegramLeadHistoryJob"
      WHERE "workspaceId"=${workspaceId} AND "sourceId"=${claim.sourceId}
      FOR UPDATE
    )
    SELECT id FROM locked
    WHERE "actorUserId"=${actorUserId} AND "leaseToken"=${claim.token}
      AND "leaseUntil" > (clock_timestamp() AT TIME ZONE 'UTC')
      AND status IN ('RUNNING', 'PAUSING')
  `);
  if (!rows.length) throw new ConflictException('LEAD_HISTORY_LEASE_LOST');
}
