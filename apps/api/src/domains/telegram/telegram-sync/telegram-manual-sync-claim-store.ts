import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { DbDueSample } from '../../../common/db-due-sample';
import type { ManualSyncClaim } from './telegram-manual-sync-operation.store';

export const MANUAL_SYNC_MAX_ATTEMPTS = 3;
const CLAIM_MS = 120_000;
const EXHAUSTION_BATCH = 8;

export async function nextManualSyncDue(prisma: Prisma.TransactionClient) {
  // Read one index head per lane/status. H-A's public due column remains
  // isolated; old cancellation may leave a terminal stats marker.
  const [next] = await prisma.$queryRaw<DbDueSample[]>`
    SELECT "dueAt", clock_timestamp() AT TIME ZONE 'UTC' AS "dbNow" FROM (
      (SELECT "dueAt", "id" FROM "TelegramManualSyncTarget"
       WHERE "dueAt" IS NOT NULL ORDER BY "dueAt", "id" LIMIT 1)
      UNION ALL
      (SELECT "statsDueAt" AS "dueAt", "id" FROM "TelegramManualSyncTarget"
       WHERE "status" = 'PENDING' AND "statsDueAt" IS NOT NULL
       ORDER BY "statsDueAt", "id" LIMIT 1)
      UNION ALL
      (SELECT "statsDueAt" AS "dueAt", "id" FROM "TelegramManualSyncTarget"
       WHERE "status" = 'RUNNING' AND "statsDueAt" IS NOT NULL
       ORDER BY "statsDueAt", "id" LIMIT 1)
      UNION ALL
      (SELECT "metricsDueAt" AS "dueAt", "id" FROM "TelegramManualSyncTarget"
       WHERE "status" = 'PENDING' AND "metricsDueAt" IS NOT NULL ORDER BY "metricsDueAt", "id" LIMIT 1)
      UNION ALL
      (SELECT "metricsDueAt" AS "dueAt", "id" FROM "TelegramManualSyncTarget"
       WHERE "status" = 'RUNNING' AND "metricsDueAt" IS NOT NULL ORDER BY "metricsDueAt", "id" LIMIT 1)
    ) lanes ORDER BY "dueAt", "id" LIMIT 1
  `;
  return next ?? null;
}

export async function claimManualSyncTarget(
  prisma: Prisma.TransactionClient,
): Promise<ManualSyncClaim | null> {
  // Expired final attempts become terminal without another remote read.
  // Bound terminalization per wake; the nearest due lookup will rearm if
  // additional exhausted rows remain.
  for (let index = 0; index < EXHAUSTION_BATCH; index += 1) {
    const claimToken = randomUUID();
    const [row] = await prisma.$queryRaw<
      Array<ManualSyncClaim | { status: 'FAILED' | 'PARTIAL' }>
    >`
      WITH public_candidate AS MATERIALIZED (
        SELECT target."id", target."dueAt" FROM "TelegramManualSyncTarget" target
        JOIN "TelegramManualSyncOperation" operation ON operation."id" = target."operationId"
        WHERE target."dueAt" <= (statement_timestamp() AT TIME ZONE 'UTC')
          AND operation."cancelledAt" IS NULL
        ORDER BY target."dueAt", target."id"
        LIMIT 1 FOR UPDATE OF target SKIP LOCKED
      ), stats_candidates AS MATERIALIZED (
        SELECT locked."id", locked."dueAt"
        FROM (VALUES ('PENDING'::"TelegramManualSyncTargetStatus"), ('RUNNING'::"TelegramManualSyncTargetStatus")) statuses(status)
        CROSS JOIN LATERAL (
          SELECT target."id", target."statsDueAt" AS "dueAt"
          FROM "TelegramManualSyncTarget" target
          JOIN "TelegramManualSyncOperation" operation ON operation."id" = target."operationId"
          WHERE target."status" = statuses.status
            AND target."statsDueAt" <= (statement_timestamp() AT TIME ZONE 'UTC')
            AND operation."cancelledAt" IS NULL
          ORDER BY target."statsDueAt", target."id" LIMIT 1 FOR UPDATE OF target SKIP LOCKED
        ) locked
      ), metrics_candidates AS MATERIALIZED (
        SELECT locked."id", locked."dueAt"
        FROM (VALUES ('PENDING'::"TelegramManualSyncTargetStatus"), ('RUNNING'::"TelegramManualSyncTargetStatus")) statuses(status)
        CROSS JOIN LATERAL (
          SELECT target."id", target."metricsDueAt" AS "dueAt"
          FROM "TelegramManualSyncTarget" target JOIN "TelegramManualSyncOperation" operation ON operation."id"=target."operationId"
          WHERE target."status"=statuses.status AND target."metricsDueAt" <= (statement_timestamp() AT TIME ZONE 'UTC') AND operation."cancelledAt" IS NULL
          ORDER BY target."metricsDueAt", target."id" LIMIT 1 FOR UPDATE OF target SKIP LOCKED
        ) locked
      ), candidate AS MATERIALIZED (
        SELECT "id" FROM (
          SELECT * FROM public_candidate UNION ALL SELECT * FROM stats_candidates UNION ALL SELECT * FROM metrics_candidates
        ) lanes ORDER BY "dueAt", "id" LIMIT 1
      ), clock AS MATERIALIZED (
        SELECT "id", (clock_timestamp() AT TIME ZONE 'UTC') AS now FROM candidate
      )
      , claimed AS (UPDATE "TelegramManualSyncTarget" target
      SET "status" = CASE WHEN target."attempts" >= ${MANUAL_SYNC_MAX_ATTEMPTS} THEN CASE WHEN (target."section" IN ('POST_METRICS','MANAGED_POSTS') AND jsonb_typeof(target."result"->'processedPosts')='number' AND (target."result"->>'processedPosts')::numeric > 0 OR target."section"='HISTORICAL_POSTS' AND jsonb_typeof(target."result"->'pointsUpserted')='number' AND (target."result"->>'pointsUpserted')::numeric > 0 OR target."section"='INVITE_LINKS' AND jsonb_typeof(target."result"->'processedLinks')='number' AND (target."result"->>'processedLinks')::numeric > 0) THEN 'PARTIAL'::"TelegramManualSyncTargetStatus" ELSE 'FAILED'::"TelegramManualSyncTargetStatus" END ELSE 'RUNNING'::"TelegramManualSyncTargetStatus" END,
        "dueAt" = CASE WHEN target."section" = 'PUBLIC_INFO' AND target."attempts" < ${MANUAL_SYNC_MAX_ATTEMPTS} THEN clock.now + (${CLAIM_MS}::double precision * INTERVAL '1 millisecond') ELSE NULL END,
        "statsDueAt" = CASE WHEN target."section" = 'BROADCAST_STATS' AND target."attempts" < ${MANUAL_SYNC_MAX_ATTEMPTS} THEN clock.now + (${CLAIM_MS}::double precision * INTERVAL '1 millisecond') ELSE NULL END,
        "metricsDueAt" = CASE WHEN target."section" NOT IN ('PUBLIC_INFO','BROADCAST_STATS') AND target."attempts" < ${MANUAL_SYNC_MAX_ATTEMPTS} THEN clock.now + (${CLAIM_MS}::double precision * INTERVAL '1 millisecond') ELSE NULL END,
        "claimToken" = CASE WHEN target."attempts" >= ${MANUAL_SYNC_MAX_ATTEMPTS} THEN NULL ELSE ${claimToken}::uuid END,
        "attempts" = CASE WHEN target."attempts" >= ${MANUAL_SYNC_MAX_ATTEMPTS} THEN target."attempts" ELSE target."attempts" + 1 END,
        "result" = CASE WHEN target."attempts" >= ${MANUAL_SYNC_MAX_ATTEMPTS} THEN COALESCE(target."result", '{}'::jsonb) || jsonb_build_object('code','RETRY_EXHAUSTED','reason',CASE WHEN target."section"='BROADCAST_STATS' THEN 'Could not refresh broadcast statistics.' WHEN target."section" IN ('POST_METRICS','HISTORICAL_POSTS') THEN 'Could not complete the metrics observation.' ELSE 'Could not refresh channel information.' END) ELSE target."result" END,
        "updatedAt" = clock.now
      FROM clock, "TelegramManualSyncOperation" operation
      WHERE target."id" = clock."id" AND operation."id" = target."operationId"
      RETURNING target."id", target."operationId", target."channelId", target."channelTitle",
        target."expectedChatId", target."expectedUsername", target."status", target."section", target."operationSection",
        COALESCE(target."dueAt", target."statsDueAt", target."metricsDueAt") AS "dueAt",
        target."claimToken", target."attempts", target."postLimit", target."postsFrom", target."inviteLinksCreatedFrom", operation."workspaceId", operation."actorUserId",
        operation."requestedAccountId", operation."requestedAccountTelegramUserId"
      ), unblocked AS (
        UPDATE "TelegramManualSyncTarget" successor SET "blockedBySection"=NULL,
          "dueAt"=CASE WHEN successor.section='PUBLIC_INFO' THEN clock.now ELSE NULL END,
          "statsDueAt"=CASE WHEN successor.section='BROADCAST_STATS' THEN clock.now ELSE NULL END,
          "metricsDueAt"=CASE WHEN successor.section NOT IN ('PUBLIC_INFO','BROADCAST_STATS') THEN clock.now ELSE NULL END,
          "updatedAt"=clock.now
        FROM claimed, clock
        WHERE claimed.status IN ('FAILED','PARTIAL') AND claimed."operationSection"='SELECTION'
          AND successor."operationId"=claimed."operationId" AND successor."channelId"=claimed."channelId"
          AND successor."blockedBySection"=claimed.section AND successor.status='PENDING'
      ) SELECT * FROM claimed
    `;
    if (!row) return null;
    if (row.status === 'RUNNING') return row;
  }
  return null;
}
