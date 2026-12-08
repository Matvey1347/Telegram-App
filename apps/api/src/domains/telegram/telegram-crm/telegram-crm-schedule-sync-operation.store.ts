import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { Prisma, TelegramCrmScheduleSyncAccount } from '@prisma/client';
import type { DbDueSample } from '../../../common/db-due-sample';
import { readTelegramImportClock } from '../telegram-channels/telegram-import-operation-time';

export type CrmScheduleSyncClaim = TelegramCrmScheduleSyncAccount & {
  workspaceId: string;
  actorUserId: string;
  acceptedAt: Date;
  claimToken: string;
};
export class CrmScheduleSyncClaimLost extends ConflictException {
  constructor() {
    super('CRM_SCHEDULE_SYNC_CLAIM_LOST');
  }
}

export async function nextCrmScheduleSyncDue(db: Prisma.TransactionClient) {
  const [row] = await db.$queryRaw<DbDueSample[]>`
    SELECT "dueAt",clock_timestamp() AT TIME ZONE 'UTC' AS "dbNow" FROM "TelegramCrmScheduleSyncAccount"
    WHERE status IN ('PENDING','RUNNING') AND "dueAt" IS NOT NULL ORDER BY "dueAt",id LIMIT 1`;
  return row ?? null;
}
export async function claimCrmScheduleSyncAccount(
  db: Prisma.TransactionClient,
) {
  const [row] = await db.$queryRaw<CrmScheduleSyncClaim[]>`
    WITH candidate AS (
      SELECT id FROM "TelegramCrmScheduleSyncAccount"
      WHERE status IN ('PENDING','RUNNING') AND "dueAt" <= (statement_timestamp() AT TIME ZONE 'UTC')
      ORDER BY "dueAt",id LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE "TelegramCrmScheduleSyncAccount" stage SET status='RUNNING',"claimToken"=${randomUUID()}::uuid,
      "dueAt"=(clock_timestamp() AT TIME ZONE 'UTC')+INTERVAL '120 seconds',
      attempts=stage.attempts+1,"updatedAt"=clock_timestamp() AT TIME ZONE 'UTC'
    FROM candidate,"TelegramCrmScheduleSyncOperation" operation
    WHERE stage.id=candidate.id AND operation.id=stage."operationId"
    RETURNING stage.*,operation."workspaceId",operation."actorUserId",operation."acceptedAt"`;
  return row ?? null;
}

export async function assertCrmScheduleSyncClaim(
  tx: Prisma.TransactionClient,
  claim: CrmScheduleSyncClaim,
) {
  const [row] = await tx.$queryRaw<{ dueAt: Date }[]>`
    SELECT stage."dueAt" FROM "TelegramCrmScheduleSyncAccount" stage
    JOIN "TelegramCrmScheduleSyncOperation" operation ON operation.id=stage."operationId"
    WHERE stage.id=${claim.id}::uuid AND stage.status='RUNNING' AND stage."claimToken"=${claim.claimToken}::uuid
      AND operation."workspaceId"=${claim.workspaceId} AND operation."actorUserId"=${claim.actorUserId}
    FOR UPDATE OF stage`;
  const now = await readTelegramImportClock(tx);
  if (!row || row.dueAt <= now) throw new CrmScheduleSyncClaimLost();
  return now;
}

export async function finishCrmScheduleSyncBatch(
  tx: Prisma.TransactionClient,
  claim: CrmScheduleSyncClaim,
) {
  const now = await assertCrmScheduleSyncClaim(tx, claim);
  const counts = await tx.telegramCrmScheduleSyncTarget.groupBy({
    by: ['status'],
    where: { accountStageId: claim.id },
    _count: { _all: true },
  });
  const count = (status: (typeof counts)[number]['status']) =>
    counts.find((row) => row.status === status)?._count._all ?? 0;
  const pending = count('PENDING'),
    success = count('SUCCESS'),
    failed = count('FAILED') + count('STALE') + claim.historyFailures;
  await tx.telegramCrmScheduleSyncAccount.update({
    where: { id: claim.id },
    data: {
      status: pending
        ? 'PENDING'
        : failed
          ? success || claim.importedConversations || claim.importedMessages
            ? 'PARTIAL'
            : 'FAILED'
          : 'SUCCESS',
      claimToken: null,
      dueAt: pending ? now : null,
      attempts: 0,
      errorCode: null,
      updatedAt: now,
    },
  });
}
