import type { DbDueSample } from '../../../common/db-due-sample';
import { randomUUID } from 'node:crypto';
import {
  Prisma,
  type TelegramPrivateChannelImportOperation as ImportRow,
} from '@prisma/client';
import type { TelegramPrivateChannelImportOperation } from '@telegram-system/shared';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import {
  IMPORT_OPERATION_HISTORY_LIMIT,
  readTelegramImportClock,
  telegramImportPruneBefore,
} from './telegram-import-operation-time';

import {
  readInitialChannelImportState,
  currentInitialImportStage,
} from './telegram-initial-import-state';

export const PRIVATE_CHANNEL_IMPORT_ACTIVE = ['PENDING', 'RUNNING'] as const;
export const PRIVATE_CHANNEL_IMPORT_OPEN = [
  ...PRIVATE_CHANNEL_IMPORT_ACTIVE,
  'AWAITING_APPROVAL',
  'CHECK_REQUIRED',
] as const;
export const PRIVATE_CHANNEL_IMPORT_EXPIRY_MS = 7 * 24 * 60 * 60_000;

const TERMINAL = ['SUCCESS', 'FAILED', 'CANCELLED'] as const;
const CLAIM_MS = 180_000;

export type PrivateChannelImportScope = Pick<
  ImportRow,
  'workspaceId' | 'actorUserId'
>;
export type PrivateChannelImportClaim = PrivateChannelImportScope &
  Pick<
    ImportRow,
    | 'id'
    | 'checkOnly'
    | 'errorCode'
    | 'expiresAt'
    | 'requestedInitialSync'
    | 'initialSync'
    | 'stageAttempts'
    | 'channelId'
  > & {
    claimToken: string;
    inviteEncrypted: string | null;
    inviteIv: string | null;
    inviteAuthTag: string | null;
  };
type CheckpointOutcome =
  | { status: 'SUCCESS'; channelId: string; errorCode?: never }
  | {
      status: 'AWAITING_APPROVAL' | 'CHECK_REQUIRED' | 'FAILED';
      channelId?: never;
      errorCode?: string;
    };

export class PrivateChannelImportClaimLost extends Error {}
export class PrivateChannelImportAccessRevoked extends Error {}

export const privateChannelImportStatusSelect = {
  id: true,
  inputDigest: true,
  status: true,
  checkOnly: true,
  requestedInitialSync: true,
  initialSync: true,
  initialSyncResult: true,
  channelId: true,
  errorCode: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.TelegramPrivateChannelImportOperationSelect;

export function privateChannelImportStatus(
  row: Prisma.TelegramPrivateChannelImportOperationGetPayload<{
    select: typeof privateChannelImportStatusSelect;
  }>,
): TelegramPrivateChannelImportOperation {
  const state = readInitialChannelImportState(row.initialSync);
  return {
    id: row.id,
    status: row.status,
    canCancel: state
      ? row.status === 'PENDING' || row.status === 'RUNNING'
      : row.status === 'PENDING' && !row.checkOnly,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    ...(row.channelId && { channelId: row.channelId }),
    ...(row.errorCode && { errorCode: row.errorCode }),
    ...(state && {
      initialSync: {
        channelId: state.channelId,
        stage: currentInitialImportStage(state),
        ...(state.metricsProcessed !== undefined && {
          metricsProcessed: state.metricsProcessed,
        }),
        ...(state.historyProcessed !== undefined && {
          historyProcessed: state.historyProcessed,
        }),
        ...(state.invitesProcessed !== undefined && {
          invitesProcessed: state.invitesProcessed,
        }),
      },
    }),
    ...((row.initialSyncResult === 'SUCCESS' ||
      row.initialSyncResult === 'FAILED' ||
      row.initialSyncResult === 'CANCELLED') && {
      initialSyncResult: row.initialSyncResult,
    }),
  };
}

export function lockPrivateChannelImportScope(
  tx: Prisma.TransactionClient,
  scope: PrivateChannelImportScope,
) {
  return acquirePostgresTransactionLock(
    tx,
    `telegram-private-channel-import:${JSON.stringify([scope.workspaceId, scope.actorUserId])}`,
  );
}

export async function assertPrivateChannelImportMembership(
  tx: Prisma.TransactionClient,
  scope: PrivateChannelImportScope,
) {
  const [member] = await tx.$queryRaw<{ present: number }[]>`
    SELECT 1 AS present FROM "WorkspaceMember"
    WHERE "workspaceId" = ${scope.workspaceId} AND "userId" = ${scope.actorUserId}
    FOR KEY SHARE
  `;
  if (!member) throw new PrivateChannelImportAccessRevoked();
}

export async function prunePrivateChannelImportHistory(
  tx: Prisma.TransactionClient,
  scope: PrivateChannelImportScope,
  now: Date,
) {
  const completed = {
    ...scope,
    mixedImportId: null,
    status: { in: [...TERMINAL] },
  };
  const old = {
    ...completed,
    updatedAt: { lt: telegramImportPruneBefore(now) },
  };
  const eligible = await tx.telegramPrivateChannelImportOperation.findFirst({
    where: old,
    select: { id: true },
  });
  if (!eligible) return;
  const protectedRows = await tx.telegramPrivateChannelImportOperation.findMany(
    {
      where: completed,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: IMPORT_OPERATION_HISTORY_LIMIT,
      select: { id: true },
    },
  );
  const stale = await tx.telegramPrivateChannelImportOperation.findMany({
    where: { ...old, id: { notIn: protectedRows.map((row) => row.id) } },
    orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    take: IMPORT_OPERATION_HISTORY_LIMIT,
    select: { id: true },
  });
  if (stale.length)
    await tx.telegramPrivateChannelImportOperation.deleteMany({
      where: { ...old, id: { in: stale.map((row) => row.id) } },
    });
}

function dueCandidate(
  status: (typeof PRIVATE_CHANNEL_IMPORT_OPEN)[number],
  claim: boolean,
) {
  return Prisma.sql`
    SELECT "id", "dueAt", "expiresAt"
    FROM "TelegramPrivateChannelImportOperation"
    WHERE "status" = ${status}::"TelegramPrivateChannelImportStatus"
      AND "dueAt" IS NOT NULL
      ${claim ? Prisma.sql`AND "dueAt" <= (statement_timestamp() AT TIME ZONE 'UTC')` : Prisma.empty}
    ORDER BY "dueAt", "id" LIMIT 1
    ${claim ? Prisma.sql`FOR UPDATE SKIP LOCKED` : Prisma.empty}
  `;
}

function dueCandidates(claim: boolean) {
  return Prisma.sql`
    WITH pending AS (${dueCandidate('PENDING', claim)}),
         running AS (${dueCandidate('RUNNING', claim)}),
         waiting AS (${dueCandidate('AWAITING_APPROVAL', claim)}),
         checking AS (${dueCandidate('CHECK_REQUIRED', claim)})
    SELECT * FROM pending UNION ALL SELECT * FROM running
    UNION ALL SELECT * FROM waiting UNION ALL SELECT * FROM checking
  `;
}

export async function nextPrivateChannelImportDue(
  prisma: Prisma.TransactionClient,
) {
  const [row] = await prisma.$queryRaw<DbDueSample[]>`
    SELECT "dueAt", clock_timestamp() AT TIME ZONE 'UTC' AS "dbNow" FROM (${dueCandidates(false)}) candidate
    ORDER BY "dueAt", "id" LIMIT 1
  `;
  return row ?? null;
}

export async function claimPrivateChannelImport(
  prisma: Prisma.TransactionClient,
): Promise<PrivateChannelImportClaim | { expired: true } | null> {
  type ClaimResult =
    | (PrivateChannelImportClaim & { expired: false })
    | { expired: true };
  const [result] = await prisma.$queryRaw<ClaimResult[]>`
    WITH candidate AS (
      SELECT * FROM (${dueCandidates(true)}) ready
      ORDER BY "dueAt", "id" LIMIT 1
    ), clock AS MATERIALIZED (
      SELECT "id", "expiresAt", (clock_timestamp() AT TIME ZONE 'UTC') AS now
      FROM candidate
    ), decision AS (
      SELECT *, "expiresAt" <= now AS expired FROM clock
    )
    UPDATE "TelegramPrivateChannelImportOperation" AS operation
    SET "status" = CASE WHEN decision.expired THEN CASE WHEN operation."initialSync" IS NOT NULL THEN 'SUCCESS' ELSE 'FAILED' END ELSE 'RUNNING' END::"TelegramPrivateChannelImportStatus",
        "claimToken" = CASE WHEN decision.expired THEN NULL ELSE ${randomUUID()} END,
        "dueAt" = CASE WHEN decision.expired THEN NULL ELSE
          LEAST(decision."expiresAt", decision.now + ${CLAIM_MS}::double precision * INTERVAL '1 millisecond') END,
        "inviteEncrypted" = CASE WHEN decision.expired THEN NULL ELSE operation."inviteEncrypted" END,
        "inviteIv" = CASE WHEN decision.expired THEN NULL ELSE operation."inviteIv" END,
        "inviteAuthTag" = CASE WHEN decision.expired THEN NULL ELSE operation."inviteAuthTag" END,
        "errorCode" = CASE WHEN decision.expired AND operation."initialSync" IS NULL THEN 'EXPIRED' ELSE operation."errorCode" END,
        "initialSyncResult" = CASE WHEN decision.expired AND operation."initialSync" IS NOT NULL THEN 'FAILED' ELSE operation."initialSyncResult" END,
        "initialSync" = CASE WHEN decision.expired THEN NULL ELSE operation."initialSync" END,
        "stageAttempts" = CASE WHEN NOT decision.expired AND operation."initialSync" IS NOT NULL THEN operation."stageAttempts"+1 ELSE operation."stageAttempts" END,
        "updatedAt" = decision.now
    FROM decision
    WHERE operation."id" = decision."id"
    RETURNING decision.expired, operation."id", operation."workspaceId", operation."actorUserId",
              operation."claimToken", operation."inviteEncrypted", operation."inviteIv",
              operation."inviteAuthTag", operation."checkOnly", operation."errorCode", operation."expiresAt", operation."channelId", operation."requestedInitialSync", operation."initialSync", operation."stageAttempts"
  `;
  if (!result) return null;
  if (result.expired) return { expired: true };
  return {
    id: result.id,
    workspaceId: result.workspaceId,
    actorUserId: result.actorUserId,
    claimToken: result.claimToken,
    inviteEncrypted: result.inviteEncrypted,
    inviteIv: result.inviteIv,
    inviteAuthTag: result.inviteAuthTag,
    checkOnly: result.checkOnly,
    errorCode: result.errorCode,
    expiresAt: result.expiresAt,
    channelId: result.channelId,
    requestedInitialSync: result.requestedInitialSync,
    initialSync: result.initialSync,
    stageAttempts: result.stageAttempts,
  };
}

function claimFilter(claim: PrivateChannelImportClaim) {
  return Prisma.sql`
    "id" = ${claim.id} AND "workspaceId" = ${claim.workspaceId} AND "actorUserId" = ${claim.actorUserId}
    AND "status" = 'RUNNING' AND "claimToken" = ${claim.claimToken}
  `;
}

export async function checkPrivateChannelImportClaim(
  prisma: Prisma.TransactionClient,
  claim: PrivateChannelImportClaim,
) {
  const [record] = await prisma.$queryRaw<{ member: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM "WorkspaceMember"
      WHERE "workspaceId" = ${claim.workspaceId} AND "userId" = ${claim.actorUserId}
    ) AS member
    FROM "TelegramPrivateChannelImportOperation"
    WHERE ${claimFilter(claim)} AND LEAST("dueAt", "expiresAt") > (clock_timestamp() AT TIME ZONE 'UTC')
  `;
  if (!record) throw new PrivateChannelImportClaimLost();
  if (!record.member) throw new PrivateChannelImportAccessRevoked();
}

export async function assertLivePrivateChannelImport(
  tx: Prisma.TransactionClient,
  claim: PrivateChannelImportClaim,
  checkMembership: boolean,
) {
  await lockPrivateChannelImportScope(tx, claim);
  if (checkMembership) await assertPrivateChannelImportMembership(tx, claim);
  const [record] = await tx.$queryRaw<
    { dueAt: Date | null; expiresAt: Date }[]
  >`
    SELECT "dueAt", "expiresAt" FROM "TelegramPrivateChannelImportOperation"
    WHERE ${claimFilter(claim)} FOR UPDATE
  `;
  if (!record?.dueAt) throw new PrivateChannelImportClaimLost();
  const now = await readTelegramImportClock(tx);
  if (record.dueAt <= now || record.expiresAt <= now)
    throw new PrivateChannelImportClaimLost();
  return now;
}

export async function checkpointPrivateChannelImport(
  tx: Prisma.TransactionClient,
  claim: PrivateChannelImportClaim,
  outcome: CheckpointOutcome,
) {
  const terminal = outcome.status === 'SUCCESS' || outcome.status === 'FAILED';
  const now = await assertLivePrivateChannelImport(
    tx,
    claim,
    outcome.status !== 'FAILED',
  );
  const { id, workspaceId, actorUserId } = claim;
  const updated = await tx.telegramPrivateChannelImportOperation.updateMany({
    where: {
      id,
      workspaceId,
      actorUserId,
      status: 'RUNNING',
      claimToken: claim.claimToken,
      dueAt: { gt: now },
      expiresAt: { gt: now },
    },
    data: {
      status: outcome.status,
      channelId: outcome.channelId ?? null,
      errorCode: outcome.errorCode ?? null,
      claimToken: null,
      updatedAt: now,
      ...(terminal
        ? {
            dueAt: null,
            inviteEncrypted: null,
            inviteIv: null,
            inviteAuthTag: null,
          }
        : { dueAt: claim.expiresAt, checkOnly: true }),
    },
  });
  if (updated.count !== 1) throw new PrivateChannelImportClaimLost();
  if (terminal)
    await prunePrivateChannelImportHistory(
      tx,
      { workspaceId, actorUserId },
      now,
    );
}
