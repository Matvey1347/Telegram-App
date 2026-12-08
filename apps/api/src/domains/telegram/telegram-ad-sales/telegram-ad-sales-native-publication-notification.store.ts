import {
  protectedConfirmationSale,
  scheduledConfirmationEligibleSale,
  scheduledConfirmationReadySale,
} from './telegram-ad-sales-protected-confirmation-eligibility';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';

export const NATIVE_PUBLICATION_NOTIFICATION_WAKE_KEY =
  'telegram_ad_sales.native_publication_notification';
export const NATIVE_CONFIRMATION_RECOVERY_WAKE_KEY =
  'telegram_ad_sales.native_confirmation_recovery';

export type NativePublicationNotificationKind = 'SCHEDULED' | 'PUBLISHED';

export type NativePublicationNotificationScope = {
  saleId: string;
  workspaceId: string;
  kind?: NativePublicationNotificationKind;
};
export type NativePublicationNotificationClaim =
  NativePublicationNotificationScope & {
    attemptId: string;
  };
export type NativePublicationNotificationOutcome =
  | 'SENT'
  | 'DISABLED'
  | 'NOT_CONNECTED'
  | 'NOT_CONFIGURED'
  | 'INELIGIBLE'
  | 'UNCERTAIN';

/** Protected sales use placement lifecycle and their own native proof. A
 * generic managed-post PUBLISHED label is insufficient for confirmation. */
const publishedReadySale = Prisma.sql`
  sale.status <> 'CANCELLED'
  AND EXISTS (SELECT 1 FROM "TelegramAdSalePlacement" placement WHERE placement."workspaceId"=sale."workspaceId" AND placement."telegramAdSaleId"=sale.id)
  AND ( ${protectedConfirmationSale} OR EXISTS (
    SELECT 1 FROM "TelegramAdSalePlacement" placement
    JOIN "TelegramManagedPost" post ON post.id=placement."managedPostId"
      AND post."workspaceId"=placement."workspaceId"
      AND post."telegramChannelId"=placement."telegramChannelId"
    WHERE placement."telegramAdSaleId"=sale.id
      AND placement."workspaceId"=sale."workspaceId"
      AND post."nativeScheduleLineageRequired"=true
  ))
  AND NOT EXISTS (
    SELECT 1 FROM "TelegramAdSalePlacement" placement
    LEFT JOIN "TelegramManagedPost" post ON post.id=placement."managedPostId"
      AND post."workspaceId"=placement."workspaceId"
      AND post."telegramChannelId"=placement."telegramChannelId"
    WHERE placement."telegramAdSaleId"=sale.id
      AND placement."workspaceId"=sale."workspaceId"
      AND (
        placement.status NOT IN ('PUBLISHED','COMPLETED')
        OR (placement."managedPostId" IS NOT NULL AND post.id IS NULL)
        OR (post."nativeScheduleLineageRequired"=true AND (
          post."nativeSchedulePublicationVerifiedAt" IS NULL
          OR NOT EXISTS (
            SELECT 1 FROM "TelegramAdSalePlacementDraftScheduleOperation" op
            JOIN "TelegramAdSalePlacementNativeScheduleAck" ack ON ack."operationId"=op.id
              AND ack."workspaceId"=op."workspaceId" AND ack."managedPostId"=op."managedPostId"
              AND ack."bookedAt"=op."bookedAt"
            WHERE op.phase='SCHEDULED' AND op."supersededByOperationId" IS NULL AND op."workspaceId"=sale."workspaceId"
              AND op."telegramAdSaleId"=sale.id AND op."telegramAdSalePlacementId"=placement.id
              AND op."telegramChannelId"=placement."telegramChannelId" AND op."managedPostId"=post.id
              AND op."bookedAt"=placement."scheduledAt"
              AND ack."publicationVerifiedAt"=post."nativeSchedulePublicationVerifiedAt"
              AND ack."publishedAt"=placement."publishedAt" AND ack."publishedAt"=post."publishedAt"
              AND cardinality(ack."publishedMessageIds")>0
              AND ack."publishedMessageIds"=post."telegramMessageIds"
              AND ack."telegramChatId"=post."nativeTelegramChatId"
              AND ack."telegramUserId"=post."nativeTelegramUserId"
              AND ack."sourceId"=post."sourceId"
              AND post."telegramMessageUrls"=ARRAY(
                SELECT 'https://t.me/c/' || regexp_replace(btrim(ack."telegramChatId"), '^(-100|-)', '') || '/' || message.id
                FROM unnest(ack."publishedMessageIds") WITH ORDINALITY AS message(id, ordinal)
                ORDER BY message.ordinal
              )
          )
        ))
      )
  )
`;

const publishedEligibleSale = Prisma.sql`
  ${publishedReadySale}
  AND sale."createdByUserId" IS NOT NULL
  AND sale."publishedBotConfirmationSentAt" IS NULL
`;

const kindFor = (scope: NativePublicationNotificationScope) =>
  scope.kind ?? 'PUBLISHED';
const eligibleSale = (kind: NativePublicationNotificationKind) =>
  kind === 'SCHEDULED'
    ? scheduledConfirmationEligibleSale
    : publishedEligibleSale;
const kindSql = (kind: NativePublicationNotificationKind) =>
  Prisma.sql`${kind}::"TelegramAdSaleNativePublicationNotificationKind"`;

export async function enqueueNativePublicationNotification(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  saleId: string,
  kind: NativePublicationNotificationKind = 'PUBLISHED',
): Promise<boolean> {
  const inserted = await tx.$executeRaw(Prisma.sql`
    INSERT INTO "TelegramAdSaleNativePublicationNotification" (
      "telegramAdSaleId", "workspaceId", kind, phase, "dueAt"
    )
    SELECT sale.id, sale."workspaceId", ${kindSql(kind)}, 'PENDING', clock_timestamp() AT TIME ZONE 'UTC'
    FROM "TelegramAdSale" sale
    WHERE sale.id=${saleId} AND sale."workspaceId"=${workspaceId}
      AND ${eligibleSale(kind)}
    ON CONFLICT ("telegramAdSaleId","workspaceId",kind) DO UPDATE
    SET phase='PENDING', "dueAt"=EXCLUDED."dueAt", "completedAt"=NULL, outcome=NULL, attempts=0
    WHERE "TelegramAdSaleNativePublicationNotification".phase='SKIPPED'
      AND "TelegramAdSaleNativePublicationNotification".outcome='INELIGIBLE'
      AND "TelegramAdSaleNativePublicationNotification"."attemptId" IS NULL
  `);
  return inserted === 1;
}

export async function findNextNativePublicationNotificationDueAt(
  db: Prisma.TransactionClient,
): Promise<Date | null> {
  // Convert the authoritative DB-clock delay to a local timer target. The
  // driver never compares an absolute DB timestamp to a potentially skewed host.
  const [next] = await db.$queryRaw<{ delayMs: number }[]>`
    SELECT GREATEST(0, CEIL(EXTRACT(EPOCH FROM
      ("dueAt" - (statement_timestamp() AT TIME ZONE 'UTC'))) * 1000))::double precision AS "delayMs"
    FROM "TelegramAdSaleNativePublicationNotification"
    WHERE phase='PENDING' AND "dueAt" IS NOT NULL
    ORDER BY "dueAt", "telegramAdSaleId", "workspaceId", kind LIMIT 1
  `;
  return next ? new Date(Date.now() + next.delayMs) : null;
}

export async function readNextNativePublicationNotification(
  db: Prisma.TransactionClient,
): Promise<
  | (NativePublicationNotificationScope & { createdByUserId: string | null })
  | null
> {
  const [next] = await db.$queryRaw<
    (NativePublicationNotificationScope & { createdByUserId: string | null })[]
  >`
    SELECT notification."telegramAdSaleId" AS "saleId",
      notification."workspaceId", notification.kind::text AS kind, sale."createdByUserId"
    FROM "TelegramAdSaleNativePublicationNotification" notification
    JOIN "TelegramAdSale" sale ON sale.id=notification."telegramAdSaleId"
      AND sale."workspaceId"=notification."workspaceId"
    WHERE notification.phase='PENDING'
      AND notification."dueAt" <= (statement_timestamp() AT TIME ZONE 'UTC')
    ORDER BY notification."dueAt", notification."telegramAdSaleId", notification."workspaceId", notification.kind
    LIMIT 1
  `;
  return next ?? null;
}

/** Commit STARTED before invoking the delivery adapter. Neither a timeout nor
 * a rolling handoff grants a second attempt at an uncertain send. */
export async function claimNativePublicationNotification(
  tx: Prisma.TransactionClient,
  scope: NativePublicationNotificationScope,
  expectedSaleUpdatedAt: Date,
): Promise<NativePublicationNotificationClaim | null> {
  const attemptId = randomUUID();
  const [claimed] = await tx.$queryRaw<
    NativePublicationNotificationClaim[]
  >(Prisma.sql`
    WITH candidate AS MATERIALIZED (
      SELECT sale.id, sale."workspaceId"
      FROM "TelegramAdSale" sale
      JOIN "TelegramAdSaleNativePublicationNotification" notification
        ON notification."telegramAdSaleId"=sale.id
        AND notification."workspaceId"=sale."workspaceId"
      WHERE sale.id=${scope.saleId} AND sale."workspaceId"=${scope.workspaceId}
        AND sale."updatedAt"=(${expectedSaleUpdatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND notification.kind=${kindSql(kindFor(scope))}
        AND notification.phase='PENDING'
        AND notification."dueAt" <= (statement_timestamp() AT TIME ZONE 'UTC')
        AND ${eligibleSale(kindFor(scope))}
      FOR SHARE OF sale SKIP LOCKED
    )
    UPDATE "TelegramAdSaleNativePublicationNotification" notification
    SET phase='STARTED', attempts=notification.attempts+1, "dueAt"=NULL, "attemptId"=${attemptId}::uuid,
      "startedAt"=clock_timestamp() AT TIME ZONE 'UTC'
    FROM candidate
    WHERE notification."telegramAdSaleId"=candidate.id
      AND notification."workspaceId"=candidate."workspaceId"
      AND notification.kind=${kindSql(kindFor(scope))}
      AND notification.phase='PENDING'
    RETURNING notification."telegramAdSaleId" AS "saleId",
      notification."workspaceId", notification.kind::text AS kind, notification."attemptId"
  `);
  return claimed ?? null;
}

/** A stale sale revision alone does not justify discarding a confirmation. */
export async function skipIneligibleNativePublicationNotification(
  tx: Prisma.TransactionClient,
  scope: NativePublicationNotificationScope,
): Promise<boolean> {
  const skipped = await tx.$executeRaw(Prisma.sql`
    UPDATE "TelegramAdSaleNativePublicationNotification" notification
    SET phase='SKIPPED', "dueAt"=NULL, "completedAt"=clock_timestamp() AT TIME ZONE 'UTC',
      outcome='INELIGIBLE'
    FROM "TelegramAdSale" sale
    WHERE notification."telegramAdSaleId"=${scope.saleId}
      AND notification."workspaceId"=${scope.workspaceId}
      AND notification.kind=${kindSql(kindFor(scope))}
      AND notification.phase='PENDING'
      AND notification."dueAt" <= (statement_timestamp() AT TIME ZONE 'UTC')
      AND sale.id=notification."telegramAdSaleId"
      AND sale."workspaceId"=notification."workspaceId"
      AND NOT (${eligibleSale(kindFor(scope))})
  `);
  return skipped === 1;
}

/** Only the original owner, with proof that the adapter was never invoked,
 * may release STARTED. There is no lease or automatic STARTED recovery. */
export async function releaseUnsentNativePublicationNotification(
  tx: Prisma.TransactionClient,
  claim: NativePublicationNotificationClaim,
): Promise<boolean> {
  const released = await tx.$executeRaw`
    UPDATE "TelegramAdSaleNativePublicationNotification"
    SET phase=CASE WHEN attempts<2 THEN 'PENDING'::"TelegramAdSaleNativePublicationNotificationPhase"
        ELSE 'SKIPPED'::"TelegramAdSaleNativePublicationNotificationPhase" END,
      "dueAt"=CASE WHEN attempts<2 THEN (clock_timestamp() AT TIME ZONE 'UTC') + INTERVAL '30 seconds' ELSE NULL END,
      "attemptId"=CASE WHEN attempts<2 THEN NULL ELSE "attemptId" END,
      "startedAt"=CASE WHEN attempts<2 THEN NULL ELSE "startedAt" END,
      "completedAt"=CASE WHEN attempts<2 THEN NULL ELSE clock_timestamp() AT TIME ZONE 'UTC' END,
      outcome=CASE WHEN attempts<2 THEN NULL ELSE 'PRECHECK_FAILED' END,
      "dispatchChatId"=NULL, "dispatchPayloadHash"=NULL, "remoteMessageId"=NULL
    WHERE "telegramAdSaleId"=${claim.saleId} AND "workspaceId"=${claim.workspaceId}
      AND kind=${kindFor(claim)}::"TelegramAdSaleNativePublicationNotificationKind"
      AND phase='STARTED' AND "attemptId"=${claim.attemptId}::uuid
  `;
  return released === 1;
}

export async function settleNativePublicationNotification(
  tx: Prisma.TransactionClient,
  claim: NativePublicationNotificationClaim,
  outcome: NativePublicationNotificationOutcome,
  remoteMessageId?: string,
): Promise<boolean> {
  if (
    outcome === 'SENT' &&
    (typeof remoteMessageId !== 'string' || !/^[1-9]\d*$/.test(remoteMessageId))
  ) {
    throw new TypeError(
      'A positive remote message ID is required for a sent confirmation.',
    );
  }
  const phase =
    outcome === 'SENT'
      ? 'SENT'
      : outcome === 'UNCERTAIN'
        ? 'UNKNOWN'
        : 'SKIPPED';
  if (outcome === 'SENT') {
    // Acquire the sale row before the notification row. This is non-critical
    // work; never wait behind a sale write while holding the notification lock.
    const [sale] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "TelegramAdSale"
      WHERE id=${claim.saleId} AND "workspaceId"=${claim.workspaceId}
      FOR NO KEY UPDATE NOWAIT
    `;
    if (!sale) return false;
  }
  const [settled] = await tx.$queryRaw<{ completedAt: Date }[]>`
    UPDATE "TelegramAdSaleNativePublicationNotification"
    SET phase=${phase}::"TelegramAdSaleNativePublicationNotificationPhase",
      "completedAt"=clock_timestamp() AT TIME ZONE 'UTC', outcome=${outcome},
      "remoteMessageId"=${outcome === 'SENT' ? remoteMessageId : null}
    WHERE "telegramAdSaleId"=${claim.saleId} AND "workspaceId"=${claim.workspaceId}
      AND kind=${kindFor(claim)}::"TelegramAdSaleNativePublicationNotificationKind"
      AND phase='STARTED' AND "attemptId"=${claim.attemptId}::uuid
    RETURNING "completedAt"
  `;
  if (!settled) return false;
  if (outcome === 'SENT') {
    // This evidence is independent of the user's sale edit revision.
    const sentAtColumn =
      kindFor(claim) === 'SCHEDULED'
        ? Prisma.raw('"scheduledBotConfirmationSentAt"')
        : Prisma.raw('"publishedBotConfirmationSentAt"');
    await tx.$executeRaw(Prisma.sql`
      UPDATE "TelegramAdSale"
      SET ${sentAtColumn}=COALESCE(${sentAtColumn},
        (${settled.completedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC'))
      WHERE id=${claim.saleId} AND "workspaceId"=${claim.workspaceId}
    `);
  }
  return true;
}

export async function deferNativePublicationNotification(
  db: Prisma.TransactionClient,
  scope: NativePublicationNotificationScope,
) {
  await db.$executeRaw`
    UPDATE "TelegramAdSaleNativePublicationNotification"
    SET "dueAt"=(clock_timestamp() AT TIME ZONE 'UTC') + INTERVAL '2 seconds'
    WHERE "telegramAdSaleId"=${scope.saleId} AND "workspaceId"=${scope.workspaceId}
      AND kind=${kindFor(scope)}::"TelegramAdSaleNativePublicationNotificationKind"
      AND phase='PENDING' AND "dueAt" <= (statement_timestamp() AT TIME ZONE 'UTC')
  `;
}

/** Each actual RPC, including the explicit emoji fallback, rechecks the same
 * current sale, immutable publication proof and configured workspace route. */
export async function recordNativePublicationNotificationDispatch(
  db: Prisma.TransactionClient,
  claim: NativePublicationNotificationClaim,
  expectedSaleUpdatedAt: Date,
  chatId: string,
  payloadHash: string,
): Promise<boolean> {
  const destination =
    kindFor(claim) === 'SCHEDULED'
      ? Prisma.raw('workspace."scheduledConfirmationDestination"')
      : Prisma.raw('workspace."publishedConfirmationDestination"');
  const changed = await db.$executeRaw(Prisma.sql`
    WITH candidate AS MATERIALIZED (
      SELECT sale.id, sale."workspaceId"
      FROM "TelegramAdSale" sale
      JOIN "Workspace" workspace ON workspace.id=sale."workspaceId"
      WHERE sale.id=${claim.saleId} AND sale."workspaceId"=${claim.workspaceId}
        AND sale."updatedAt"=(${expectedSaleUpdatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND ${eligibleSale(kindFor(claim))}
        AND ((${destination}='TELEGRAM_GROUP' AND workspace."telegramNotificationChatId"=${chatId})
          OR (${destination}='TELEGRAM_PRIVATE' AND workspace."telegramNotificationUserChatId"=${chatId}))
      FOR SHARE OF sale, workspace NOWAIT
    )
    UPDATE "TelegramAdSaleNativePublicationNotification" notification
    SET "dispatchChatId"=${chatId}, "dispatchPayloadHash"=${payloadHash}
    FROM candidate WHERE notification."telegramAdSaleId"=candidate.id
      AND notification."workspaceId"=candidate."workspaceId"
      AND notification.kind=${kindSql(kindFor(claim))}
      AND notification.phase='STARTED' AND notification."attemptId"=${claim.attemptId}::uuid
      AND (notification."dispatchChatId" IS NULL OR notification."dispatchChatId"=${chatId})
  `);
  return changed === 1;
}

/** Local-only material snapshot. An FK insert is blocked by the sale FOR
 * UPDATE only for this short transaction, never across a Telegram RPC. */
export async function lockNativePublicationNotificationMaterial(
  tx: Prisma.TransactionClient,
  scope: NativePublicationNotificationScope,
) {
  await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
  const [sale] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "TelegramAdSale" WHERE id=${scope.saleId}
      AND "workspaceId"=${scope.workspaceId} FOR UPDATE NOWAIT
  `;
  if (!sale) return false;
  await tx.$queryRaw`
    SELECT id FROM "TelegramAdSalePlacement"
    WHERE "telegramAdSaleId"=${scope.saleId} AND "workspaceId"=${scope.workspaceId}
    FOR SHARE NOWAIT
  `;
  await tx.$queryRaw`
    SELECT post.id FROM "TelegramManagedPost" post JOIN "TelegramAdSalePlacement" placement
      ON placement."managedPostId"=post.id AND placement."workspaceId"=post."workspaceId"
      AND placement."telegramChannelId"=post."telegramChannelId"
    WHERE placement."telegramAdSaleId"=${scope.saleId} AND placement."workspaceId"=${scope.workspaceId}
    FOR SHARE OF post NOWAIT
  `;
  return true;
}

export async function usesProtectedSaleConfirmation(
  db: Prisma.TransactionClient,
  scope: NativePublicationNotificationScope,
): Promise<boolean> {
  const [row] = await db.$queryRaw<{ protected: boolean }[]>(Prisma.sql`
    SELECT EXISTS(SELECT 1 FROM "TelegramAdSale" sale
      WHERE sale.id=${scope.saleId} AND sale."workspaceId"=${scope.workspaceId}
        AND (${protectedConfirmationSale} OR EXISTS (
          SELECT 1 FROM "TelegramAdSalePlacement" placement
          JOIN "TelegramManagedPost" post ON post.id=placement."managedPostId"
            AND post."workspaceId"=placement."workspaceId"
            AND post."telegramChannelId"=placement."telegramChannelId"
          WHERE placement."telegramAdSaleId"=sale.id AND placement."workspaceId"=sale."workspaceId"
            AND post."nativeScheduleLineageRequired"=true
        ))) AS protected
  `);
  return row?.protected === true;
}

/** Bootstrap/finite rolling only: a final mixed legacy projection can commit
 * before its enqueue callback. Protected admission is off until old writers
 * drain, so we never infer a new send for an unjournaled old production sale. */
export async function recoverProtectedConfirmationDue(
  db: Prisma.TransactionClient,
  kind: NativePublicationNotificationKind,
): Promise<number> {
  return db.$executeRaw(Prisma.sql`
    WITH candidates AS MATERIALIZED (
      SELECT sale.id, sale."workspaceId"
      FROM "TelegramAdSale" sale
      WHERE EXISTS (
        SELECT 1 FROM "TelegramAdSalePlacementDraftScheduleOperation" operation
        WHERE operation."workspaceId"=sale."workspaceId" AND operation."telegramAdSaleId"=sale.id AND operation.phase='SCHEDULED' AND operation."supersededByOperationId" IS NULL
      )
      AND ${eligibleSale(kind)}
      AND NOT EXISTS (
        SELECT 1 FROM "TelegramAdSaleNativePublicationNotification" existing
        WHERE existing."telegramAdSaleId"=sale.id AND existing."workspaceId"=sale."workspaceId"
          AND existing.kind=${kindSql(kind)}
      )
      ORDER BY sale."workspaceId", sale.id LIMIT 100
    )
    INSERT INTO "TelegramAdSaleNativePublicationNotification" ("telegramAdSaleId","workspaceId",kind,phase,"dueAt")
    SELECT id,"workspaceId",${kindSql(kind)},'PENDING',clock_timestamp() AT TIME ZONE 'UTC' FROM candidates
    ON CONFLICT ("telegramAdSaleId","workspaceId",kind) DO NOTHING
  `);
}

export async function protectedConfirmationReady(
  db: Prisma.TransactionClient,
  scope: NativePublicationNotificationScope,
) {
  const ready =
    kindFor(scope) === 'SCHEDULED'
      ? scheduledConfirmationReadySale
      : publishedReadySale;
  const [row] = await db.$queryRaw<{ ready: boolean }[]>(Prisma.sql`
    SELECT EXISTS(SELECT 1 FROM "TelegramAdSale" sale WHERE sale.id=${scope.saleId}
      AND sale."workspaceId"=${scope.workspaceId} AND ${ready}) AS ready
  `);
  return row?.ready === true;
}
