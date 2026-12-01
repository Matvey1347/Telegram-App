import type { PrismaService } from '../../../prisma/prisma.service';

export type DashboardPromotionArrival = {
  inviteLinkId: string;
  channelId: string;
  arrivals: number | null;
  partial?: boolean;
};

// Use placement boundaries when a shared link also receives traffic outside VP.
export function readDashboardMutualPromotion(
  prisma: PrismaService,
  workspaceId: string,
  from: Date,
  to: Date,
) {
  return prisma.$queryRaw<DashboardPromotionArrival[]>`
    WITH windows AS (
      SELECT participant."inviteLinkId", participant."telegramChannelId" AS "channelId",
        COALESCE(participant."baselineCapturedAt", folder."activatedAt", folder."startsAt") AS start_at,
        COALESCE(participant."finalCapturedAt", folder."endsAt") AS end_at,
        participant."inviteJoinedAtStart" AS opening,
        participant."inviteJoinedAtEnd" AS closing,
        participant."inviteRequestedAtStart" AS opening_pending,
        participant."inviteRequestedAtEnd" AS closing_pending
      FROM "MutualPromotionFolder" folder
      JOIN "MutualPromotionFolderParticipant" participant
        ON participant."folderId" = folder."id" AND participant."workspaceId" = folder."workspaceId"
      WHERE folder."workspaceId" = ${workspaceId} AND participant."role" = 'PUBLISHER'
        AND folder."status" IN ('ACTIVE', 'DELETING', 'COMPLETED')
        AND folder."startsAt" <= ${to} AND folder."endsAt" >= ${from}
      UNION ALL
      SELECT target->>'inviteLinkId', target->>'telegramChannelId', plan."scheduledAt",
        COALESCE(plan."trackingEndsAt", plan."scheduledAt" + INTERVAL '24 hours'),
        (baseline->>'joinedCount')::int, NULL::int,
        CASE WHEN jsonb_typeof(baseline->'requestedCount') = 'number'
          THEN (baseline->>'requestedCount')::int END, NULL::int
      FROM "CrossPromotionPlan" plan
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(plan."targets") = 'array' THEN plan."targets" ELSE '[]'::jsonb END
      ) target
      LEFT JOIN LATERAL (
        SELECT item AS baseline FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(plan."baselineTargetCounters") = 'array'
            THEN plan."baselineTargetCounters" ELSE '[]'::jsonb END
        ) item
        WHERE item->>'inviteLinkId' = target->>'inviteLinkId'
          AND jsonb_typeof(item->'joinedCount') = 'number'
        LIMIT 1
      ) opening_counter ON TRUE
      WHERE plan."workspaceId" = ${workspaceId} AND plan."kind" = 'DIRECT_MUTUAL'
        AND plan."status" IN ('ACTIVE', 'COMPLETED')
        AND plan."scheduledAt" <= ${to}
        AND COALESCE(plan."trackingEndsAt", plan."scheduledAt" + INTERVAL '24 hours') >= ${from}
    ), observed AS (
      SELECT measurement."inviteLinkId", measurement."channelId", measurement.start_at, measurement.end_at,
        CASE WHEN endpoints.opening IS NOT NULL AND endpoints.closing IS NOT NULL
          THEN activity.arrivals END AS arrivals,
        activity.partial
      FROM windows measurement
      JOIN "TelegramInviteLink" link ON link."id" = measurement."inviteLinkId"
        AND link."telegramChannelId" = measurement."channelId"
        AND link."workspaceId" = ${workspaceId}
      JOIN "TelegramChannel" channel ON channel."id" = measurement."channelId"
        AND channel."workspaceId" = ${workspaceId} AND NOT channel."isTest"
        AND channel."archivedAt" IS NULL
      LEFT JOIN LATERAL (
        SELECT snapshot."joinedCount", snapshot."requestedCount"
        FROM "TelegramInviteLinkSnapshot" snapshot
        WHERE snapshot."workspaceId" = ${workspaceId} AND snapshot."inviteLinkId" = link."id"
          AND snapshot."joinedCount" IS NOT NULL
          AND snapshot."syncedAt" <= GREATEST(${from}, measurement.start_at)
          AND snapshot."syncedAt" >= measurement.start_at - INTERVAL '1 day'
        ORDER BY snapshot."syncedAt" DESC LIMIT 1
      ) first ON TRUE
      LEFT JOIN LATERAL (
        SELECT joined, pending FROM (
          SELECT snapshot."joinedCount" AS joined, snapshot."requestedCount" AS pending,
            snapshot."syncedAt" AS observed_at, 0 AS priority
          FROM "TelegramInviteLinkSnapshot" snapshot
          WHERE snapshot."workspaceId" = ${workspaceId} AND snapshot."inviteLinkId" = link."id"
            AND snapshot."joinedCount" IS NOT NULL
            AND snapshot."syncedAt" > GREATEST(${from}, measurement.start_at)
            AND snapshot."syncedAt" <= LEAST(${to}, measurement.end_at)
          UNION ALL
          SELECT link."joinedCount",
            CASE WHEN link."requestedObserved" IS TRUE
              AND link."requestedObservedAt" = link."joinedObservedAt" THEN link."requestedCount" END,
            link."joinedObservedAt", 1
          WHERE link."joinedObserved" IS TRUE
            AND link."joinedObservedAt" > GREATEST(${from}, measurement.start_at)
            AND link."joinedObservedAt" <= LEAST(${to}, measurement.end_at)
        ) latest ORDER BY observed_at DESC, priority DESC LIMIT 1
      ) last ON TRUE
      CROSS JOIN LATERAL (
        SELECT
          CASE WHEN measurement.start_at >= ${from} AND measurement.opening IS NOT NULL
            THEN measurement.opening ELSE first."joinedCount" END AS opening,
          CASE WHEN measurement.start_at >= ${from} AND measurement.opening IS NOT NULL
            THEN measurement.opening_pending ELSE first."requestedCount" END AS opening_pending,
          CASE WHEN measurement.end_at <= ${to} AND measurement.closing IS NOT NULL
            THEN measurement.closing ELSE last.joined END AS closing,
          CASE WHEN measurement.end_at <= ${to} AND measurement.closing IS NOT NULL
            THEN measurement.closing_pending ELSE last.pending END AS closing_pending
      ) endpoints
      CROSS JOIN LATERAL (
        SELECT SUM(GREATEST(0, counter - previous)) AS arrivals, BOOL_OR(partial) AS partial
        FROM (
          SELECT counter, LAG(counter) OVER (ORDER BY observed_at, boundary) AS previous, partial
          FROM (
            SELECT joined + CASE WHEN partial THEN 0 ELSE COALESCE(pending, 0) END AS counter,
              observed_at, boundary, partial
            FROM (
              SELECT *, COUNT(*) FILTER (WHERE pending IS NULL) OVER () > 0
                AND link."createsJoinRequest" IS DISTINCT FROM false AS partial
              FROM (
                SELECT endpoints.opening AS joined, endpoints.opening_pending AS pending,
                  GREATEST(${from}, measurement.start_at) AS observed_at, -1 AS boundary
                UNION ALL
                SELECT snapshot."joinedCount", snapshot."requestedCount", snapshot."syncedAt", 0
                FROM "TelegramInviteLinkSnapshot" snapshot
                WHERE snapshot."workspaceId" = ${workspaceId} AND snapshot."inviteLinkId" = link."id"
                  AND snapshot."joinedCount" IS NOT NULL
                  AND snapshot."syncedAt" > GREATEST(${from}, measurement.start_at)
                  AND snapshot."syncedAt" < LEAST(${to}, measurement.end_at)
                UNION ALL
                SELECT endpoints.closing, endpoints.closing_pending, LEAST(${to}, measurement.end_at), 1
              ) observations
            ) comparable
          ) counters
        ) changes
      ) activity
      WHERE measurement.start_at <= ${to} AND measurement.end_at >= ${from}
    ), ordered AS (
      SELECT *,
        MAX(end_at) OVER (PARTITION BY "inviteLinkId" ORDER BY start_at, end_at
          ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS previous_end
      FROM observed
    ), grouped AS (
      SELECT *, SUM(CASE WHEN previous_end >= start_at THEN 0 ELSE 1 END)
        OVER (PARTITION BY "inviteLinkId" ORDER BY start_at, end_at) AS window_group
      FROM ordered
    )
    SELECT "inviteLinkId", "channelId",
      SUM(arrivals)::float8 AS arrivals, COUNT(arrivals) < COUNT(*) OR BOOL_OR(partial) AS partial
    FROM (
      SELECT "inviteLinkId", "channelId", MAX(arrivals) AS arrivals, BOOL_OR(partial) AS partial
      FROM grouped GROUP BY "inviteLinkId", "channelId", window_group
    ) windows_by_link
    GROUP BY "inviteLinkId", "channelId"
  `;
}
