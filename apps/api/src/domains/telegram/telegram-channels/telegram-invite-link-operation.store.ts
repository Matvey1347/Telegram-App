import { randomUUID } from 'node:crypto';
import { Prisma, TelegramInviteLinkStage } from '@prisma/client';
import type { TelegramInviteLinkOperation } from '@telegram-system/shared';
import { readTelegramImportClock } from './telegram-import-operation-time';

export const INVITE_OPERATION_ACTIVE = ['PENDING', 'PREPARING', 'STARTED', 'ACKED'] as const;
export const MAX_INVITE_EXPORT_ATTEMPTS = 3;
const CLAIM_MS = 60_000;
export type InviteClaim = TelegramInviteLinkStage & {
  workspaceId: string;
  actorUserId: string;
};
export class InviteClaimLost extends Error {}
export class InviteAccessChanged extends Error {}

export const inviteOperationInclude = {
  stages: { orderBy: { ordinal: 'asc' } },
} as const satisfies Prisma.TelegramInviteLinkOperationInclude;

export function inviteOperationView(
  row: Prisma.TelegramInviteLinkOperationGetPayload<{ include: typeof inviteOperationInclude }>,
): TelegramInviteLinkOperation {
  const items: TelegramInviteLinkOperation['items'] = row.stages.map((stage) => {
    const status = stage.phase === 'PREPARING' || stage.phase === 'STARTED' || stage.phase === 'ACKED'
      ? 'RUNNING'
      : stage.phase;
    const receipt = stage.receipt as { url: string; title: string } | null;
    return {
      channelId: stage.channelId,
      title: stage.title,
      status,
      ...(status === 'SUCCESS' && stage.resultId && receipt
        ? { result: { id: stage.resultId, name: receipt.title, url: receipt.url } }
        : {}),
      ...(stage.errorCode ? { error: stage.errorCode } : {}),
      ...(status === 'FAILED' && stage.attempts < MAX_INVITE_EXPORT_ATTEMPTS
        ? { canRetry: true }
        : {}),
      ...(status === 'UNKNOWN' && receipt && stage.projectionAttempts < MAX_INVITE_EXPORT_ATTEMPTS ? { canRetry: true, retryProjection: true } : {}),
      ...(status === 'UNKNOWN' && receipt ? { remoteConfirmed: true } : {}),
    };
  });
  const completed = items.filter((item) => item.status !== 'PENDING' && item.status !== 'RUNNING').length;
  const successes = items.filter((item) => item.status === 'SUCCESS').length;
  const status = completed < items.length
    ? items.some((item) => item.status !== 'PENDING') ? 'RUNNING' : 'PENDING'
    : successes === items.length ? 'SUCCESS'
      : successes ? 'PARTIAL'
        : items.every((item) => item.status === 'CANCELLED') ? 'CANCELLED' : 'FAILED';
  return {
    id: row.id,
    clientCommandId: row.clientCommandId,
    status,
    total: items.length,
    completed,
    items,
    createdAt: row.createdAt.toISOString(),
    updatedAt: new Date(Math.max(row.createdAt.getTime(), ...row.stages.map((stage) => stage.updatedAt.getTime()))).toISOString(),
  };
}

export async function nextInviteWake(db: Prisma.TransactionClient) {
  const [row] = await db.$queryRaw<{ delayMs: number }[]>`
    SELECT GREATEST(0, CEIL(EXTRACT(EPOCH FROM ("dueAt" -
      (statement_timestamp() AT TIME ZONE 'UTC'))) * 1000))::double precision AS "delayMs"
    FROM "TelegramInviteLinkStage"
    WHERE "dueAt" IS NOT NULL AND phase IN ('PENDING','PREPARING','STARTED','ACKED')
    ORDER BY "dueAt", id LIMIT 1
  `;
  return row ? new Date(Date.now() + row.delayMs) : null;
}

/** Expired STARTED is evidence, never another send. The same attempt can still
 * record a late positive ACK; its owner remains immutable until ACK. */
export async function claimInviteStage(db: Prisma.TransactionClient) {
  return (await db.$queryRaw<InviteClaim[]>`
    WITH candidate AS (
      SELECT id FROM "TelegramInviteLinkStage"
      WHERE "dueAt" <= (statement_timestamp() AT TIME ZONE 'UTC')
        AND phase IN ('PENDING','PREPARING','STARTED','ACKED')
      ORDER BY "dueAt", id LIMIT 1 FOR UPDATE SKIP LOCKED
    ), updated AS (
      UPDATE "TelegramInviteLinkStage" s SET
        phase = CASE
          WHEN s.phase='STARTED' THEN 'UNKNOWN'::"TelegramInviteLinkStagePhase"
          WHEN s.phase='ACKED' AND s."projectionAttempts">=${MAX_INVITE_EXPORT_ATTEMPTS} THEN 'UNKNOWN'::"TelegramInviteLinkStagePhase"
          WHEN s.phase='ACKED' THEN s.phase
          WHEN s.attempts>=${MAX_INVITE_EXPORT_ATTEMPTS} THEN 'FAILED'::"TelegramInviteLinkStagePhase"
          ELSE 'PREPARING'::"TelegramInviteLinkStagePhase" END,
        "errorCode" = CASE WHEN s.phase='STARTED' THEN 'REMOTE_OUTCOME_UNKNOWN'
          WHEN s.phase='ACKED' AND s."projectionAttempts">=${MAX_INVITE_EXPORT_ATTEMPTS} THEN 'ACK_PROJECTION_REQUIRED'
          WHEN s.phase!='ACKED' AND s.attempts>=${MAX_INVITE_EXPORT_ATTEMPTS} THEN 'PREPARATION_EXHAUSTED'
          ELSE NULL END,
        owner = CASE WHEN s.phase='STARTED' THEN s.owner ELSE ${randomUUID()} END,
        "dueAt" = CASE WHEN s.phase='STARTED'
          OR (s.phase='ACKED' AND s."projectionAttempts">=${MAX_INVITE_EXPORT_ATTEMPTS})
          OR (s.phase!='ACKED' AND s.attempts>=${MAX_INVITE_EXPORT_ATTEMPTS}) THEN NULL
          ELSE (clock_timestamp() AT TIME ZONE 'UTC') + ${CLAIM_MS} * INTERVAL '1 millisecond' END,
        attempts = CASE WHEN s.phase IN ('PENDING','PREPARING') AND s.attempts<${MAX_INVITE_EXPORT_ATTEMPTS} THEN s.attempts+1 ELSE s.attempts END,
        "projectionAttempts" = CASE WHEN s.phase='ACKED' AND s."projectionAttempts"<${MAX_INVITE_EXPORT_ATTEMPTS}
          THEN s."projectionAttempts"+1 ELSE s."projectionAttempts" END,
        "updatedAt" = clock_timestamp() AT TIME ZONE 'UTC'
      FROM candidate WHERE s.id=candidate.id RETURNING s.*
    )
    SELECT u.*, o."workspaceId", o."actorUserId"
    FROM updated u JOIN "TelegramInviteLinkOperation" o ON o.id=u."operationId"
  `)[0] ?? null;
}

export async function lockInviteClaim(
  tx: Prisma.TransactionClient,
  claim: InviteClaim,
  phase: 'PREPARING' | 'ACKED',
) {
  const [row] = await tx.$queryRaw<{ dueAt: Date }[]>`
    SELECT "dueAt" FROM "TelegramInviteLinkStage"
    WHERE id=${claim.id}::uuid AND phase=${phase}::"TelegramInviteLinkStagePhase"
      AND owner=${claim.owner} FOR UPDATE
  `;
  if (!row) throw new InviteClaimLost();
  const now = await readTelegramImportClock(tx);
  if (row.dueAt <= now) throw new InviteClaimLost();
  return now;
}

export async function assertInviteAccess(tx: Prisma.TransactionClient, claim: InviteClaim, requireActor = true) {
  const channel = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "TelegramChannel" WHERE id=${claim.channelId}
      AND "workspaceId"=${claim.workspaceId} AND "telegramChatId"=${claim.telegramChatId}
      AND "isActive" AND "archivedAt" IS NULL FOR SHARE
  `;
  if (!channel.length) throw new InviteAccessChanged();
  if (!requireActor) return;
  const membership = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "WorkspaceMember" WHERE "workspaceId"=${claim.workspaceId}
      AND "userId"=${claim.actorUserId} FOR SHARE
  `;
  const account = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "TelegramUserAccountIntegration" WHERE id=${claim.accountId}
      AND "workspaceId"=${claim.workspaceId} AND "telegramUserId"=${claim.telegramUserId}
      AND "isActive" AND status='connected' AND "sessionEncrypted" IS NOT NULL FOR SHARE
  `;
  if (!membership.length || !account.length) throw new InviteAccessChanged();
}

export async function beginInviteExport(tx: Prisma.TransactionClient, claim: InviteClaim) {
  await lockInviteClaim(tx, claim, 'PREPARING');
  await assertInviteAccess(tx, claim);
  const now = await lockInviteClaim(tx, claim, 'PREPARING');
  if (claim.expiresAt && claim.expiresAt <= now) throw new InviteAccessChanged();
  await tx.telegramInviteLinkStage.update({
    where: { id: claim.id },
    data: { phase: 'STARTED', updatedAt: now, dueAt: new Date(now.getTime() + CLAIM_MS) },
  });
}

export async function recordInviteAck(
  db: Prisma.TransactionClient,
  claim: InviteClaim,
  receipt: Prisma.InputJsonObject,
) {
  const now = await readTelegramImportClock(db);
  return db.telegramInviteLinkStage.updateMany({
    where: { id: claim.id, owner: claim.owner, phase: { in: ['STARTED', 'UNKNOWN'] }, receipt: { equals: Prisma.DbNull } },
    data: { phase: 'ACKED', receipt, dueAt: now, owner: null, updatedAt: now, errorCode: null },
  });
}
