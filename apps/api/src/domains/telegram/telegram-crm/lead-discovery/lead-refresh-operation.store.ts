import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Prisma, type TelegramLeadRefreshStage } from '@prisma/client';
import type { LeadIngestResult } from '@telegram-system/shared';
import type { DbDueSample } from '../../../../common/db-due-sample';
import { readTelegramImportClock } from '../../telegram-channels/telegram-import-operation-time';
import type { LeadHistoryPage } from './lead-history-page';

export type LeadRefreshClaim = TelegramLeadRefreshStage & {
  workspaceId: string;
  actorUserId: string;
  claimToken: string;
  bindingKey: string;
  accountId: string;
  acceptedAt: Date;
};

export class LeadRefreshClaimLost extends ConflictException {
  constructor() {
    super('LEAD_REFRESH_CLAIM_LOST');
  }
}

export async function nextLeadRefreshDue(
  db: Prisma.TransactionClient,
  allowedSources?: string[],
) {
  const scope = allowedSources
    ? Prisma.sql`AND stage."sourceId"=ANY(${allowedSources}::text[])`
    : Prisma.empty;
  const [row] = await db.$queryRaw<DbDueSample[]>`
    SELECT stage."dueAt", clock_timestamp() AT TIME ZONE 'UTC' AS "dbNow"
    FROM "TelegramLeadRefreshStage" stage
    WHERE stage.status IN ('PENDING','RUNNING') AND stage."dueAt" IS NOT NULL
      ${scope}
      AND (stage.status='RUNNING' OR NOT EXISTS (
        SELECT 1 FROM "TelegramLeadRefreshStage" running WHERE running."accountId"=stage."accountId" AND running.status='RUNNING'
      ))
    ORDER BY stage."dueAt",stage.id LIMIT 1`;
  return row ?? null;
}

export async function claimLeadRefreshStage(
  db: Prisma.TransactionClient,
  allowedSources?: string[],
) {
  const scope = allowedSources
    ? Prisma.sql`AND stage."sourceId"=ANY(${allowedSources}::text[])`
    : Prisma.empty;
  const [row] = await db.$queryRaw<LeadRefreshClaim[]>`
    WITH candidate AS (
      SELECT stage.id
      FROM "TelegramLeadRefreshStage" stage
      WHERE stage.status IN ('PENDING','RUNNING')
        ${scope}
        AND stage."dueAt" <= (statement_timestamp() AT TIME ZONE 'UTC')
        AND (stage.status='RUNNING' OR NOT EXISTS (
          SELECT 1 FROM "TelegramLeadRefreshStage" running WHERE running."accountId"=stage."accountId" AND running.status='RUNNING'
        ))
      ORDER BY stage."dueAt",stage.id FOR UPDATE SKIP LOCKED LIMIT 1
    )
    UPDATE "TelegramLeadRefreshStage" stage
    SET status='RUNNING', "claimToken"=${randomUUID()}::uuid,
      "dueAt"=(clock_timestamp() AT TIME ZONE 'UTC')+INTERVAL '120 seconds',
      attempts=stage.attempts+1,"updatedAt"=clock_timestamp() AT TIME ZONE 'UTC'
    FROM candidate,"TelegramLeadRefreshOperation" operation
    WHERE stage.id=candidate.id AND operation.id=stage."operationId"
    RETURNING stage.*,operation."workspaceId",operation."actorUserId",operation."acceptedAt"`;
  return row ?? null;
}

export async function assertLeadRefreshClaim(
  tx: Prisma.TransactionClient,
  claim: LeadRefreshClaim,
) {
  const [row] = await tx.$queryRaw<{ dueAt: Date }[]>`
    SELECT stage."dueAt" FROM "TelegramLeadRefreshStage" stage
    JOIN "TelegramLeadRefreshOperation" operation ON operation.id=stage."operationId"
    WHERE stage.id=${claim.id}::uuid AND stage.status='RUNNING'
      AND stage."claimToken"=${claim.claimToken}::uuid AND stage.pages=${claim.pages}
      AND operation."workspaceId"=${claim.workspaceId} AND operation."actorUserId"=${claim.actorUserId}
    FOR UPDATE OF stage`;
  const now = await readTelegramImportClock(tx);
  if (!row || row.dueAt <= now) throw new LeadRefreshClaimLost();
  return now;
}

export async function commitLeadRefreshPage(
  tx: Prisma.TransactionClient,
  claim: LeadRefreshClaim,
  result: LeadIngestResult,
  page: LeadHistoryPage,
) {
  const now = await assertLeadRefreshClaim(tx, claim);
  if (
    result.historyFenceLost ||
    result.blockedSourceIds?.includes(claim.sourceId)
  )
    throw new ConflictException('LEAD_REFRESH_SOURCE_CHANGED');
  const pages = claim.pages + 1;
  const hasMore = page.hasMore && !page.reachedCutoff;
  const validCursor =
    page.nextBeforeId !== null &&
    Number.isSafeInteger(page.nextBeforeId) &&
    page.nextBeforeId > 0 &&
    (claim.beforeId === null || page.nextBeforeId < claim.beforeId);
  const invalid = hasMore && !validCursor;
  const complete = !hasMore || pages === 10;
  await tx.telegramLeadRefreshStage.update({
    where: { id: claim.id },
    data: {
      pages,
      received: { increment: result.received },
      beforeId: validCursor ? page.nextBeforeId : claim.beforeId,
      status: invalid ? 'FAILED' : complete ? 'SUCCESS' : 'PENDING',
      truncated: hasMore && pages === 10,
      attempts: 0,
      claimToken: null,
      dueAt: invalid || complete ? null : now,
      updatedAt: now,
      errorCode: invalid ? 'LEAD_REFRESH_CURSOR_INVALID' : null,
    },
  });
}
