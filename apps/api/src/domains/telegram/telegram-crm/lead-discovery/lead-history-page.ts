import { ConflictException } from '@nestjs/common';
import type { Prisma, TelegramLeadHistoryJob } from '@prisma/client';
import type { LeadIngestResult } from '@telegram-system/shared';
import { assertLeadHistoryLease } from './lead-history-lease';
import { HISTORY_RUNNING, HISTORY_PAUSING } from './lead-history-status';

export type LeadHistoryPage = {
  nextBeforeId: number | null;
  hasMore: boolean;
  reachedCutoff: boolean;
};

export type LeadHistoryPageCommit = (
  tx: Prisma.TransactionClient,
  result: LeadIngestResult,
  page: LeadHistoryPage,
) => Promise<void>;

const MAX_PAGES = 1000;

/** Commit the progress of exactly the page admitted under this claim.
 * The caller owns the encompassing material/outbox transaction.
 */
export async function commitLeadHistoryPage(
  tx: Prisma.TransactionClient,
  job: Pick<
    TelegramLeadHistoryJob,
    | 'workspaceId'
    | 'sourceId'
    | 'actorUserId'
    | 'beforeId'
    | 'pages'
    | 'bindingKey'
    | 'generationId'
  >,
  token: string,
  result: LeadIngestResult,
  page: LeadHistoryPage,
) {
  await assertLeadHistoryLease(tx, job.workspaceId, job.actorUserId, {
    sourceId: job.sourceId,
    token,
    bindingKey: job.bindingKey,
  });
  if (result.historyFenceLost)
    throw new ConflictException('LEAD_HISTORY_SOURCE_CHANGED');
  if (result.blockedSourceIds?.includes(job.sourceId))
    throw new ConflictException('LEAD_HISTORY_ACCESS_REVOKED');
  const complete = page.reachedCutoff || !page.hasMore;
  const validCursor =
    page.nextBeforeId !== null &&
    Number.isSafeInteger(page.nextBeforeId) &&
    page.nextBeforeId > 0 &&
    (job.beforeId === null || page.nextBeforeId < job.beforeId);
  const error =
    !complete && !validCursor
      ? 'LEAD_HISTORY_CURSOR_INVALID'
      : !complete && job.pages + 1 >= MAX_PAGES
        ? 'LEAD_HISTORY_PAGE_LIMIT'
        : null;
  const where = {
    workspaceId: job.workspaceId,
    sourceId: job.sourceId,
    actorUserId: job.actorUserId,
    leaseToken: token,
    bindingKey: job.bindingKey,
    generationId: job.generationId,
    beforeId: job.beforeId,
    pages: job.pages,
  };
  const data = {
    pages: { increment: 1 },
    received: { increment: result.received },
    beforeId: validCursor ? page.nextBeforeId : complete ? null : job.beforeId,
    lastErrorCode: error,
    ...(result.gap || result.filtered ? { hasGaps: true } : {}),
  };
  const current = await tx.telegramLeadHistoryJob.updateMany({
    where: { ...where, status: HISTORY_RUNNING },
    data: {
      ...data,
      ...(complete || error
        ? {
            status: complete ? 'COMPLETED' : 'PAUSED',
            completedAt: complete ? new Date() : null,
            leaseToken: null,
            leaseUntil: null,
          }
        : {}),
    },
  });
  if (current.count) return;
  const paused = await tx.telegramLeadHistoryJob.updateMany({
    where: { ...where, status: HISTORY_PAUSING },
    data: {
      ...data,
      status: 'PAUSED',
      completedAt: null,
      leaseToken: null,
      leaseUntil: null,
    },
  });
  if (!paused.count) throw new ConflictException('LEAD_HISTORY_LEASE_LOST');
}
