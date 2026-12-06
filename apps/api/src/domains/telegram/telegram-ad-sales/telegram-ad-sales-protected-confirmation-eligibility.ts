import { Prisma } from '@prisma/client';

/** Operation history survives deletion of a target placement/post. Any such
 * history keeps this sale on the protected confirmation route. */
export const protectedConfirmationSale = Prisma.sql`
  EXISTS (
    SELECT 1 FROM "TelegramAdSalePlacementDraftScheduleOperation" history
    WHERE history."workspaceId"=sale."workspaceId"
      AND history."telegramAdSaleId"=sale.id
  )
`;

// These fragments use aliases supplied by scheduledConfirmationEligibleSale.
// Match the native observation ID/checkpoint validation at the durable edge.
function validMessageIds(ids: Prisma.Sql) {
  return Prisma.sql`
    cardinality(${ids}) BETWEEN 1 AND 100
    AND cardinality(${ids}) = (
      SELECT count(DISTINCT message.id) FROM unnest(${ids}) AS message(id)
    )
    AND NOT EXISTS (
      SELECT 1 FROM unnest(${ids}) AS message(id)
      WHERE CASE
        WHEN message.id ~ '^[1-9][0-9]{0,9}$'
          THEN message.id::bigint > 2147483647
        ELSE true
      END
    )
  `;
}

const validNativeCheckpoint = Prisma.sql`
  op."nativeDispatchStartedAt" IS NOT NULL
  AND jsonb_typeof(op."nativeUpdatesCheckpoint")='object'
  AND NOT EXISTS (
    SELECT 1 FROM unnest(ARRAY['pts','qts','date','seq']) AS part(key)
    WHERE CASE
      WHEN jsonb_typeof(op."nativeUpdatesCheckpoint"->part.key)='number'
        AND (op."nativeUpdatesCheckpoint"->>part.key) ~ '^(0|[1-9][0-9]{0,9})$'
      THEN (op."nativeUpdatesCheckpoint"->>part.key)::bigint > 2147483647
        OR (part.key='date' AND (op."nativeUpdatesCheckpoint"->>part.key)::bigint=0)
      ELSE true
    END
  )
`;

const nativeAckMatches = Prisma.sql`
  ack."operationId" IS NOT NULL
  AND ack."workspaceId"=op."workspaceId"
  AND ack."managedPostId"=op."managedPostId"
  AND ack."bookedAt"=op."bookedAt"
  AND ack."postUpdatedAt"=op."resultPostUpdatedAt"
  AND post."nativeScheduleLineageRequired"=true
  AND post."sourceType"='MTPROTO'
  AND NULLIF(ack."sourceId", '') IS NOT NULL
  AND ack."sourceId"=post."sourceId"
  AND ack."telegramChatId"=post."nativeTelegramChatId"
  AND ack."telegramChatId"=channel."telegramChatId"
  AND ack."telegramUserId" ~ '^[1-9][0-9]*$'
  AND ack."telegramUserId"=post."nativeTelegramUserId"
  AND ${validMessageIds(Prisma.sql`ack."scheduledMessageIds"`)}
  AND ${validNativeCheckpoint}
`;

const localEvidence = Prisma.sql`
  ack."operationId" IS NULL
  AND op."nativeDispatchStartedAt" IS NULL
  AND op."nativeUpdatesCheckpoint" IS NULL
  AND post."nativeScheduleLineageRequired"=false
`;

const acceptedCurrentSchedule = Prisma.sql`
  placement.status='SCHEDULED'
  AND post.status='SCHEDULED'
  AND placement."updatedAt">=op."resultPlacementUpdatedAt"
  AND post."updatedAt">=op."resultPostUpdatedAt"
  AND post."scheduledAt"=op."bookedAt"
  AND post."publishedAt" IS NULL
  AND cardinality(post."telegramMessageIds")=0
  AND NULLIF(post."sourceId", '') IS NOT NULL
  AND (
    (
      ${localEvidence}
      AND post."sourceType"='BOT' AND post."scheduleMode"='LOCAL'
      AND post."telegramRemoteStatus"='NONE'
      AND cardinality(post."telegramScheduledMessageIds")=0
    )
    OR (
      ${nativeAckMatches}
      AND post."scheduleMode"='TELEGRAM_NATIVE'
      AND post."telegramRemoteStatus"='SCHEDULED'
      AND post."nativeSchedulePublicationVerifiedAt" IS NULL
      AND ack."publicationVerifiedAt" IS NULL
      AND post."telegramScheduledMessageIds"=ack."scheduledMessageIds"
    )
  )
`;

const acceptedHistoricalSchedule = Prisma.sql`
  placement.status IN ('PUBLISHED','COMPLETED')
  AND placement."updatedAt">=op."resultPlacementUpdatedAt"
  AND post."updatedAt">=op."resultPostUpdatedAt"
  AND (
    -- Delivery of a locally scheduled post can clear its scheduleMode and
    -- scheduledAt. The exact accepted placement schedule remains evidence.
    ${localEvidence}
    OR (
      ${nativeAckMatches}
      AND post.status='PUBLISHED'
      AND ack."publicationVerifiedAt"=post."nativeSchedulePublicationVerifiedAt"
      AND ack."publishedAt"=placement."publishedAt"
      AND ack."publishedAt"=post."publishedAt"
      AND cardinality(post."telegramScheduledMessageIds")=0
      AND ack."publishedMessageIds"=post."telegramMessageIds"
      AND ${validMessageIds(Prisma.sql`ack."publishedMessageIds"`)}
    )
  )
`;

const exactAcceptedPlacement = Prisma.sql`
  op."workspaceId"=placement."workspaceId"
  AND op."telegramAdSaleId"=placement."telegramAdSaleId"
  AND op."telegramAdSalePlacementId"=placement.id
  AND op."telegramChannelId"=placement."telegramChannelId"
  AND op."managedPostId"=placement."managedPostId"
  AND op."bookedAt"=placement."scheduledAt"
  AND op."bookedAt"=placement."scheduledManagedAt"
  AND op.phase='SCHEDULED'
  AND op."resultPlacementUpdatedAt" IS NOT NULL
  AND op."resultPostUpdatedAt" IS NOT NULL
`;

const exactAcceptedActor = Prisma.sql`
  SELECT op."actorUserId"
  FROM "TelegramAdSalePlacementDraftScheduleOperation" op
  JOIN "TelegramAdSalePlacement" placement
    ON placement.id=op."telegramAdSalePlacementId"
    AND placement."workspaceId"=op."workspaceId"
    AND placement."telegramAdSaleId"=op."telegramAdSaleId"
  JOIN "TelegramManagedPost" post ON post.id=placement."managedPostId"
    AND post."workspaceId"=placement."workspaceId"
    AND post."telegramChannelId"=placement."telegramChannelId"
  JOIN "TelegramChannel" channel ON channel.id=placement."telegramChannelId"
    AND channel."workspaceId"=placement."workspaceId"
  LEFT JOIN "TelegramAdSalePlacementNativeScheduleAck" ack ON ack."operationId"=op.id
  WHERE op."workspaceId"=sale."workspaceId"
    AND op."telegramAdSaleId"=sale.id
    AND ${exactAcceptedPlacement}
    AND ((${acceptedCurrentSchedule}) OR (${acceptedHistoricalSchedule}))
  ORDER BY op."createdAt" DESC, op.id DESC LIMIT 1
`;

const protectedPlacement = Prisma.sql`
  post."nativeScheduleLineageRequired"=true
  OR EXISTS (
    SELECT 1 FROM "TelegramAdSalePlacementDraftScheduleOperation" history
    WHERE history."workspaceId"=placement."workspaceId"
      AND history."telegramAdSaleId"=placement."telegramAdSaleId"
      AND history."telegramAdSalePlacementId"=placement.id
  )
`;

const acceptedLegacyPlacement = Prisma.sql`
  (
    placement.status='SCHEDULED'
    AND placement."scheduledManagedAt"=placement."scheduledAt"
    AND post.status='SCHEDULED' AND post."scheduledAt"=placement."scheduledAt"
    AND post."publishedAt" IS NULL AND cardinality(post."telegramMessageIds")=0
    AND NULLIF(post."sourceId",'') IS NOT NULL
    AND (
      (post."scheduleMode"='LOCAL' AND post."sourceType"='BOT'
        AND post."telegramRemoteStatus"='NONE' AND cardinality(post."telegramScheduledMessageIds")=0)
      OR (post."scheduleMode"='TELEGRAM_NATIVE' AND post."sourceType"='MTPROTO'
        AND post."telegramRemoteStatus"='SCHEDULED'
        AND post."nativeTelegramChatId"=channel."telegramChatId"
        AND post."nativeTelegramUserId" ~ '^[1-9][0-9]*$'
        AND ${validMessageIds(Prisma.sql`post."telegramScheduledMessageIds"`)})
    )
  )
  OR (
    placement.status IN ('PUBLISHED','COMPLETED') AND placement."publishedAt" IS NOT NULL
    AND post.status='PUBLISHED' AND post."publishedAt" IS NOT NULL
    AND post."telegramIdVerificationStatus"='VERIFIED'
    AND ${validMessageIds(Prisma.sql`post."telegramMessageIds"`)}
  )
`;

/** SQL predicate with outer alias sale. Every extant placement must be
 * accepted, and protected placement histories cannot fall back to legacy
 * managed-post labels if their exact original schedule has been lost. */
export const scheduledConfirmationReadySale = Prisma.sql`
  ${protectedConfirmationSale}
  AND sale.status <> 'CANCELLED'
  AND EXISTS (
    SELECT 1 FROM "TelegramAdSalePlacement" placement
    WHERE placement."workspaceId"=sale."workspaceId"
      AND placement."telegramAdSaleId"=sale.id
  )
  AND NOT EXISTS (
    SELECT 1 FROM "TelegramAdSalePlacement" placement
    LEFT JOIN "TelegramManagedPost" post
      ON post.id=placement."managedPostId"
      AND post."workspaceId"=placement."workspaceId"
      AND post."telegramChannelId"=placement."telegramChannelId"
    LEFT JOIN "TelegramChannel" channel
      ON channel.id=placement."telegramChannelId"
      AND channel."workspaceId"=placement."workspaceId"
    WHERE placement."workspaceId"=sale."workspaceId"
      AND placement."telegramAdSaleId"=sale.id
      AND (
        placement.status NOT IN ('SCHEDULED','PUBLISHED','COMPLETED')
        OR post.id IS NULL
        OR channel.id IS NULL
        OR EXISTS (
          SELECT 1 FROM "TelegramAdSalePlacementDraftScheduleOperation" pending
          WHERE pending."workspaceId"=placement."workspaceId"
            AND pending."telegramAdSaleId"=placement."telegramAdSaleId"
            AND pending."telegramAdSalePlacementId"=placement.id
            AND pending.phase IN ('DRAFT','SCHEDULE','VERIFY')
        )
        OR (
          (${protectedPlacement})
          AND NOT EXISTS (
            SELECT 1 FROM "TelegramAdSalePlacementDraftScheduleOperation" op
            LEFT JOIN "TelegramAdSalePlacementNativeScheduleAck" ack
              ON ack."operationId"=op.id
            WHERE ${exactAcceptedPlacement}
              AND (
                (${acceptedCurrentSchedule})
                OR (${acceptedHistoricalSchedule})
              )
          )
        )
        OR ((${protectedPlacement}) IS NOT TRUE AND (${acceptedLegacyPlacement}) IS NOT TRUE)
      )
  )
`;

export const scheduledConfirmationEligibleSale = Prisma.sql`
  ${scheduledConfirmationReadySale}
  AND sale."scheduledBotConfirmationSentAt" IS NULL
  AND (sale."createdByUserId" IS NOT NULL OR (${exactAcceptedActor}) IS NOT NULL)
`;

export async function readProtectedConfirmationActor(
  db: Prisma.TransactionClient,
  scope: { saleId: string; workspaceId: string },
): Promise<string | null> {
  const [row] = await db.$queryRaw<{ actorUserId: string | null }[]>(Prisma.sql`
    SELECT COALESCE(sale."createdByUserId", (${exactAcceptedActor})) AS "actorUserId"
    FROM "TelegramAdSale" sale
    WHERE sale.id=${scope.saleId} AND sale."workspaceId"=${scope.workspaceId}
      AND ${protectedConfirmationSale}
  `);
  return row?.actorUserId ?? null;
}
