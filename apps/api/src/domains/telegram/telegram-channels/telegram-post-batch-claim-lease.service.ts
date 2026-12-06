import { Injectable } from '@nestjs/common';
import { Prisma, TelegramPostBatchDeliveryStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';

const PUBLICATION_CLAIM_MS = 60_000;
const DELETION_CLAIM_MS = 5 * 60 * 1_000;

export type PostBatchLeaseRow = {
  id: string;
  workspaceId: string;
  claimOwner: string;
};
type ClaimedStatus =
  | typeof TelegramPostBatchDeliveryStatus.PUBLISHING
  | typeof TelegramPostBatchDeliveryStatus.DELETING;

export class PostBatchClaimLost extends Error {
  constructor() {
    super('Post batch delivery ownership expired');
  }
}

/** Locks exactly one claim, then tests ownership against PostgreSQL time. */
export async function assertLivePostBatchClaim(
  tx: Prisma.TransactionClient,
  row: PostBatchLeaseRow,
  status: ClaimedStatus,
) {
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "TelegramPostBatchDelivery"
    WHERE "id" = ${row.id} AND "workspaceId" = ${row.workspaceId}
    FOR UPDATE
  `;
  if (!locked) throw new PostBatchClaimLost();
  const [claim] = await tx.$queryRaw<{ now: Date; claimExpiresAt: Date }[]>`
    WITH clock AS MATERIALIZED (
      SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now
    )
    SELECT clock.now, delivery."claimExpiresAt"
    FROM "TelegramPostBatchDelivery" delivery
    JOIN "TelegramPostBatch" batch ON batch."id" = delivery."batchId"
    CROSS JOIN clock
    WHERE delivery."id" = ${row.id}
      AND delivery."workspaceId" = ${row.workspaceId}
      AND batch."workspaceId" = ${row.workspaceId}
      AND batch."status" = 'ACTIVE'
      AND delivery."status" = ${status}::"TelegramPostBatchDeliveryStatus"
      AND delivery."claimOwner" = ${row.claimOwner}
      AND delivery."claimExpiresAt" > clock.now
  `;
  if (!claim) throw new PostBatchClaimLost();
  return claim;
}

@Injectable()
export class TelegramPostBatchClaimLeaseService {
  constructor(private readonly prisma: PrismaService) {}

  async runWithClaims<T>(
    rows: PostBatchLeaseRow[],
    status: ClaimedStatus,
    work: (held: PostBatchLeaseRow[]) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<{ held: false } | { held: true; value: T }> {
    const held = await this.renew(rows, status, signal);
    if (!held.length) return { held: false };
    // A timed-out transport cannot keep either persisted claim alive. Every
    // subsequent mutation must recheck the original token and DB clock.
    return { held: true, value: await work(held) };
  }

  private async renew(
    rows: PostBatchLeaseRow[],
    status: ClaimedStatus,
    signal?: AbortSignal,
  ) {
    const held: PostBatchLeaseRow[] = [];
    for (const row of rows) {
      try {
        await this.prisma.$transaction(async (tx) => {
          signal?.throwIfAborted();
          const { now } = await assertLivePostBatchClaim(tx, row, status);
          signal?.throwIfAborted();
          const result = await tx.telegramPostBatchDelivery.updateMany({
            where: {
              id: row.id,
              workspaceId: row.workspaceId,
              status,
              claimOwner: row.claimOwner,
            },
            data: {
              claimExpiresAt: new Date(
                now.getTime() +
                  (status === 'PUBLISHING'
                    ? PUBLICATION_CLAIM_MS
                    : DELETION_CLAIM_MS),
              ),
            },
          });
          if (result.count !== 1) throw new PostBatchClaimLost();
        });
        held.push(row);
      } catch (error) {
        if (!(error instanceof PostBatchClaimLost)) throw error;
      }
    }
    return held;
  }
}
