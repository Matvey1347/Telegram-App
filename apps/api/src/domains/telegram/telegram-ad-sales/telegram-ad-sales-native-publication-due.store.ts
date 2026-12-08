import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';

export const NATIVE_PUBLICATION_LINEAGE_WAKE_KEY =
  'telegram_ad_sales.native_publication_lineage';
const leaseMs = 120_000;
const maxAttempts = 2;
const retryDelayMs = 30_000;

export type NativePublicationDueClaim = {
  operationId: string;
  workspaceId: string;
  managedPostId: string;
  bookedAt: Date;
  actorUserId: string;
  clientCommandId: string;
  telegramAdSaleId: string;
  telegramAdSalePlacementId: string;
  telegramChannelId: string;
  publicationCheckOwner: string;
  publicationCheckDueAt: Date;
  publicationCheckAttempts: number;
};

export class NativePublicationDueClaimLost extends Error {
  constructor() {
    super('Native publication verification claim is no longer live.');
  }
}

/** Only the exact acknowledged, accepted schedule is eligible. A crashed
 * final attempt is drained without granting another remote verification. */
export async function claimNativePublicationDue(
  db: Prisma.TransactionClient,
  workerOwner: string,
): Promise<NativePublicationDueClaim | null> {
  if (!workerOwner)
    throw new TypeError('A verification worker owner is required.');
  const owner = `${workerOwner}:${randomUUID()}`;
  const [claim] = await db.$queryRaw<NativePublicationDueClaim[]>`
    WITH candidate AS MATERIALIZED (
      SELECT ack."operationId", operation."actorUserId",
        operation."clientCommandId", operation."telegramAdSaleId",
        operation."telegramAdSalePlacementId", operation."telegramChannelId"
      FROM "TelegramAdSalePlacementNativeScheduleAck" ack
      JOIN "TelegramAdSalePlacementDraftScheduleOperation" operation
        ON operation.id=ack."operationId" AND operation."workspaceId"=ack."workspaceId"
        AND operation."managedPostId"=ack."managedPostId"
        AND operation."bookedAt"=ack."bookedAt"
        AND operation.phase='SCHEDULED' AND operation."supersededByOperationId" IS NULL
      WHERE ack."publicationVerifiedAt" IS NULL
        AND ack."publicationCheckDueAt" IS NOT NULL
        AND GREATEST(ack."publicationCheckDueAt", ack."manualPublicationCheckUntil") <= (statement_timestamp() AT TIME ZONE 'UTC')
        AND ack."bookedAt" <= (statement_timestamp() AT TIME ZONE 'UTC')
      ORDER BY GREATEST(ack."publicationCheckDueAt", ack."manualPublicationCheckUntil"), ack."operationId"
      LIMIT 1 FOR UPDATE OF ack SKIP LOCKED
    ), clock AS MATERIALIZED (
      SELECT candidate.*, clock_timestamp() AT TIME ZONE 'UTC' AS now
      FROM candidate
    ), claimed AS (
      UPDATE "TelegramAdSalePlacementNativeScheduleAck" ack
      SET "manualPublicationCheckOwner"=NULL, "manualPublicationCheckUntil"=NULL,
        "publicationCheckOwner"=CASE WHEN ack."publicationCheckAttempts" < ${maxAttempts}
          THEN ${owner} ELSE NULL END,
        "publicationCheckDueAt"=CASE WHEN ack."publicationCheckAttempts" < ${maxAttempts}
          THEN clock.now + (${leaseMs}::double precision * INTERVAL '1 millisecond') ELSE NULL END,
        "publicationCheckAttempts"=CASE WHEN ack."publicationCheckAttempts" < ${maxAttempts}
          THEN ack."publicationCheckAttempts"+1 ELSE ack."publicationCheckAttempts" END
      FROM clock WHERE ack."operationId"=clock."operationId"
      RETURNING ack."operationId", ack."workspaceId", ack."managedPostId", ack."bookedAt",
        clock."actorUserId", clock."clientCommandId", clock."telegramAdSaleId",
        clock."telegramAdSalePlacementId", clock."telegramChannelId",
        ack."publicationCheckOwner", ack."publicationCheckDueAt", ack."publicationCheckAttempts"
    )
    SELECT * FROM claimed WHERE "publicationCheckOwner" IS NOT NULL
  `;
  return claim ?? null;
}

/** Call in the proof projection transaction, before recording any publication
 * evidence. A replacement owner or expired lease cannot commit the proof. */
export async function assertLiveNativePublicationDue(
  tx: Prisma.TransactionClient,
  claim: NativePublicationDueClaim,
): Promise<Date> {
  const [clock] = await tx.$queryRaw<{ dueAt: Date; now: Date }[]>`
    WITH locked AS MATERIALIZED (
      SELECT ack."publicationCheckDueAt" AS "dueAt"
      FROM "TelegramAdSalePlacementNativeScheduleAck" ack
      JOIN "TelegramAdSalePlacementDraftScheduleOperation" operation
        ON operation.id=ack."operationId" AND operation."workspaceId"=ack."workspaceId"
        AND operation."managedPostId"=ack."managedPostId"
        AND operation."bookedAt"=ack."bookedAt"
        AND operation.phase='SCHEDULED' AND operation."supersededByOperationId" IS NULL
      WHERE ack."operationId"=${claim.operationId}::uuid
        AND ack."workspaceId"=${claim.workspaceId} AND ack."managedPostId"=${claim.managedPostId}
        AND ack."bookedAt"=(${claim.bookedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND operation."actorUserId"=${claim.actorUserId}
        AND operation."clientCommandId"=${claim.clientCommandId}::uuid
        AND operation."telegramAdSaleId"=${claim.telegramAdSaleId}
        AND operation."telegramAdSalePlacementId"=${claim.telegramAdSalePlacementId}
        AND operation."telegramChannelId"=${claim.telegramChannelId}
        AND ack."publicationVerifiedAt" IS NULL
        AND ack."publicationCheckOwner"=${claim.publicationCheckOwner}
        AND ack."publicationCheckAttempts"=${claim.publicationCheckAttempts}
        AND ack."publicationCheckDueAt"=(${claim.publicationCheckDueAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
      FOR UPDATE OF ack SKIP LOCKED
    )
    SELECT "dueAt", clock_timestamp() AT TIME ZONE 'UTC' AS now FROM locked
  `;
  if (!clock || clock.dueAt <= clock.now)
    throw new NativePublicationDueClaimLost();
  return clock.now;
}

export async function settleNativePublicationDueFailure(
  tx: Prisma.TransactionClient,
  claim: NativePublicationDueClaim,
): Promise<void> {
  let now: Date;
  try {
    now = await assertLiveNativePublicationDue(tx, claim);
  } catch (error) {
    if (error instanceof NativePublicationDueClaimLost) return;
    throw error;
  }
  await tx.$executeRaw`
    UPDATE "TelegramAdSalePlacementNativeScheduleAck"
    SET "publicationCheckOwner"=NULL,
      "publicationCheckDueAt"=CASE WHEN "publicationCheckAttempts" < ${maxAttempts}
        THEN (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')
          + (${retryDelayMs}::double precision * INTERVAL '1 millisecond')
        ELSE NULL END
    WHERE "operationId"=${claim.operationId}::uuid AND "workspaceId"=${claim.workspaceId}
      AND "publicationVerifiedAt" IS NULL
      AND "publicationCheckOwner"=${claim.publicationCheckOwner}
      AND "publicationCheckAttempts"=${claim.publicationCheckAttempts}
      AND "publicationCheckDueAt"=(${claim.publicationCheckDueAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
  `;
}

export async function findNextNativePublicationWakeAt(
  db: Prisma.TransactionClient,
): Promise<Date | null> {
  const [next] = await db.$queryRaw<{ dueAt: Date; now: Date }[]>`
    SELECT GREATEST(ack."publicationCheckDueAt", ack."manualPublicationCheckUntil") AS "dueAt", clock_timestamp() AT TIME ZONE 'UTC' AS now
    FROM "TelegramAdSalePlacementNativeScheduleAck" ack
    JOIN "TelegramAdSalePlacementDraftScheduleOperation" operation
      ON operation.id=ack."operationId" AND operation."workspaceId"=ack."workspaceId"
      AND operation."managedPostId"=ack."managedPostId"
      AND operation."bookedAt"=ack."bookedAt"
      AND operation.phase='SCHEDULED' AND operation."supersededByOperationId" IS NULL
    WHERE ack."publicationVerifiedAt" IS NULL
      AND ack."publicationCheckDueAt" IS NOT NULL
    ORDER BY GREATEST(ack."publicationCheckDueAt", ack."manualPublicationCheckUntil"), ack."operationId" LIMIT 1
  `;
  // Convert DB-clock delay to the host timer domain; clock skew cannot spin the idle lane.
  return next
    ? new Date(
        Date.now() + Math.max(0, next.dueAt.getTime() - next.now.getTime()),
      )
    : null;
}

/** Only startup/finite rolling handoff scans this index. A prior compatible
 * writer can commit its terminal schedule after the additive migration. */
export async function recoverUnarmedNativePublicationDue(
  db: Prisma.TransactionClient,
): Promise<number> {
  return db.$executeRaw`
    WITH candidate AS MATERIALIZED (
      SELECT ack."operationId"
      FROM "TelegramAdSalePlacementNativeScheduleAck" ack
      JOIN "TelegramAdSalePlacementDraftScheduleOperation" op ON op.id=ack."operationId"
        AND op."workspaceId"=ack."workspaceId" AND op."managedPostId"=ack."managedPostId"
        AND op."bookedAt"=ack."bookedAt" AND op.phase='SCHEDULED' AND op."supersededByOperationId" IS NULL
      JOIN "TelegramManagedPost" post ON post.id=ack."managedPostId"
        AND post."workspaceId"=ack."workspaceId" AND post."telegramChannelId"=op."telegramChannelId"
      JOIN "TelegramAdSalePlacement" placement ON placement.id=op."telegramAdSalePlacementId"
        AND placement."workspaceId"=ack."workspaceId" AND placement."telegramAdSaleId"=op."telegramAdSaleId"
        AND placement."telegramChannelId"=op."telegramChannelId" AND placement."managedPostId"=post.id
      WHERE ack."publicationVerifiedAt" IS NULL AND ack."publicationCheckDueAt" IS NULL
        AND ack."publicationCheckAttempts"=0 AND op."nativeUpdatesCheckpoint" IS NOT NULL
        AND post."nativeScheduleLineageRequired" AND post.status='SCHEDULED'
        AND placement.status='SCHEDULED' AND placement."scheduledAt"=ack."bookedAt"
        AND post."scheduledAt"=ack."bookedAt"
      ORDER BY ack."operationId"
      LIMIT 100 FOR UPDATE OF ack SKIP LOCKED
    )
    UPDATE "TelegramAdSalePlacementNativeScheduleAck" ack
    SET "publicationCheckDueAt"=GREATEST(ack."bookedAt" + INTERVAL '5 seconds', clock_timestamp() AT TIME ZONE 'UTC')
    FROM candidate WHERE ack."operationId"=candidate."operationId"
  `;
}
