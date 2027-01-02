import type { Prisma } from '@prisma/client';
import { AUDIENCE_TAG_WHERE, audienceSide } from './telegram-crm-audience-tag';

/** Called under the workspace tag lock when an audience definition appears. */
export async function enqueueAudienceBackfill(
  tx: Prisma.TransactionClient,
  workspaceId: string,
) {
  const tags = await tx.telegramAdvertiserTag.findMany({
    where: { workspaceId, ...AUDIENCE_TAG_WHERE },
    select: { name: true, audienceKey: true, systemKey: true },
  });
  if (
    !tags.some((tag) => audienceSide(tag) === 'внут') ||
    !tags.some((tag) => audienceSide(tag) === 'внеш')
  )
    return false;
  const startedAt = new Date();
  await tx.$executeRaw`
    INSERT INTO "TelegramCrmAudienceBackfillJob" ("workspaceId", "startedAt")
    VALUES (${workspaceId}, ${startedAt}) ON CONFLICT ("workspaceId") DO NOTHING
  `;
  await tx.telegramCrmAudienceBackfillJob.updateMany({
    where: { workspaceId, finishedAt: { not: null } },
    data: {
      startedAt,
      finishedAt: null,
      cursorId: null,
      cursorSentAt: null,
      reconcileCursor: null,
      reconcileDone: false,
      reconciled: 0,
      scanned: 0,
      currentCpm: 0,
      approximateViews: 0,
      deferred: 0,
      claimToken: null,
      leaseUntil: null,
    },
  });
  return true;
}
