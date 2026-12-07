import type { DbDueSample } from '../../../common/db-due-sample';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import type { TelegramManualSyncSection } from '@telegram-system/shared';
import { MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT } from '@telegram-system/shared';

export type ManualSyncSection = 'PUBLIC_INFO' | 'BROADCAST_STATS';
export type ManualSyncScope = { workspaceId: string; actorUserId: string };
export type ManualSyncAdmission = {
  clientCommandId: string;
  scope: 'WORKSPACE' | 'CHANNEL';
  section?: TelegramManualSyncSection;
  channelId?: string | null;
  telegramUserAccountId?: string | null;
  saveSelection?: boolean;
  postLimit?: number;
};

type FrozenTarget = {
  channelId: string;
  channelTitle: string;
  expectedChatId: string | null;
  expectedUsername: string | null;
};

export type ManualSyncClaim = FrozenTarget &
  ManualSyncScope & {
    id: string;
    operationId: string;
    section: ManualSyncSection;
    operationSection?: TelegramManualSyncSection;
    status: 'RUNNING';
    dueAt: Date;
    claimToken: string;
    attempts: number;
    requestedAccountId: string | null;
    requestedAccountTelegramUserId: string | null;
  };

export type ManualSyncOutcome = {
  status: 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'CANCELLED' | 'PENDING';
  result?: Prisma.InputJsonValue;
  retryAfterMs?: number;
  refundAttempt?: boolean;
};

export const MANUAL_SYNC_MAX_ATTEMPTS = 3;
export const MANUAL_SYNC_MAX_RETRY_MS = 7 * 24 * 60 * 60_000;
const CLAIM_MS = 120_000;
const MAX_TARGETS = 1_000;
const MAX_ACTIVE_OPERATIONS = 3;
const EXHAUSTION_BATCH = 8;

export const manualSyncOperationSelect = {
  id: true,
  clientCommandId: true,
  scope: true,
  section: true,
  requestedChannelId: true,
  saveSelection: true,
  requestedPostLimit: true,
  acceptedAt: true,
  cancelledAt: true,
} as const satisfies Prisma.TelegramManualSyncOperationSelect;

export const manualSyncTargetSelect = {
  id: true,
  channelId: true,
  channelTitle: true,
  section: true,
  status: true,
  result: true,
  updatedAt: true,
} as const satisfies Prisma.TelegramManualSyncTargetSelect;

export class ManualSyncClaimLost extends Error {}
export class ManualSyncAccessRevoked extends Error {}

async function dbClock(tx: Prisma.TransactionClient) {
  const [row] = await tx.$queryRaw<{ now: Date }[]>`
    SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now
  `;
  return row.now;
}

function usernameIdentity(value: string | null) {
  return value?.trim().replace(/^@/, '').toLowerCase() || null;
}

async function assertMembership(
  tx: Prisma.TransactionClient,
  scope: ManualSyncScope,
) {
  const members = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "WorkspaceMember"
    WHERE "workspaceId" = ${scope.workspaceId} AND "userId" = ${scope.actorUserId}
    FOR SHARE
  `;
  if (!members.length)
    throw new ManualSyncAccessRevoked('Workspace access revoked');
}

async function assertRequestedAccount(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  accountId: string,
  expectedTelegramUserId?: string | null,
): Promise<string> {
  const [account] = await tx.$queryRaw<{ telegramUserId: string | null }[]>`
    SELECT "telegramUserId" FROM "TelegramUserAccountIntegration"
    WHERE "workspaceId" = ${workspaceId} AND "id" = ${accountId}
      AND "isActive" = TRUE AND "status" = 'connected'
    FOR SHARE
  `;
  if (
    !account?.telegramUserId ||
    !/^[1-9]\d*$/.test(account.telegramUserId) ||
    (expectedTelegramUserId !== undefined &&
      account.telegramUserId !== expectedTelegramUserId)
  )
    throw new ManualSyncAccessRevoked(
      'Requested Telegram account identity is unavailable or changed',
    );
  return account.telegramUserId;
}

async function freezeTargets(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  requestedChannelId: string | null,
  requestedAccountId: string | null,
  saveSelection = false,
): Promise<FrozenTarget[]> {
  const targets = await tx.$queryRaw<FrozenTarget[]>(Prisma.sql`
    SELECT channel."id" AS "channelId", channel."title" AS "channelTitle",
      channel."telegramChatId" AS "expectedChatId", channel."username" AS "expectedUsername"
    FROM "TelegramChannel" channel
    WHERE channel."workspaceId" = ${workspaceId}
      AND channel."isActive" = TRUE AND channel."archivedAt" IS NULL
      ${requestedChannelId ? Prisma.sql`AND channel."id" = ${requestedChannelId}` : Prisma.empty}
      AND EXISTS (SELECT 1 FROM "TelegramChannelAdminLink" link
        WHERE link."workspaceId" = ${workspaceId} AND link."telegramChannelId" = channel."id")
    ORDER BY channel."id"
    LIMIT ${MAX_TARGETS + 1} ${saveSelection ? Prisma.sql`FOR NO KEY UPDATE OF channel` : Prisma.sql`FOR SHARE OF channel`}
  `);
  if (requestedChannelId && !targets.length)
    throw new NotFoundException(
      'Active administrable Telegram channel not found',
    );
  if (targets.length > MAX_TARGETS)
    throw new BadRequestException(
      `Manual sync supports at most ${MAX_TARGETS} channels per operation. Select channels separately.`,
    );
  if (targets.length) {
    // Hold one representative admin-link row per target for the admission
    // transaction. If access changed between the two reads, reject instead
    // of silently accepting a shortened manifest.
    const admins = await tx.$queryRaw<{ channelId: string }[]>(Prisma.sql`
      SELECT target.id AS "channelId"
      FROM unnest(ARRAY[${Prisma.join(targets.map((target) => target.channelId))}]::text[]) target(id)
      JOIN LATERAL (
        SELECT link."id" FROM "TelegramChannelAdminLink" link
        WHERE link."workspaceId" = ${workspaceId} AND link."telegramChannelId" = target.id
          ${requestedAccountId ? Prisma.sql`AND link."telegramUserAccountIntegrationId" = ${requestedAccountId}` : Prisma.empty}
        ORDER BY link."id" LIMIT 1 FOR SHARE
      ) admin ON TRUE
    `);
    if (admins.length !== targets.length) {
      if (requestedAccountId)
        throw new BadRequestException(
          'The requested account must be linked to every target channel',
        );
      throw new ConflictException(
        'Channel access changed during admission; retry the synchronization command',
      );
    }
  }
  return targets.map((target) => ({
    ...target,
    expectedUsername: usernameIdentity(target.expectedUsername),
  }));
}

export async function admitManualSync(
  prisma: PrismaService,
  scope: ManualSyncScope,
  input: ManualSyncAdmission,
): Promise<string> {
  const clientCommandId = input.clientCommandId.toLowerCase();
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      clientCommandId,
    )
  )
    throw new BadRequestException('Invalid manual synchronization command ID');
  const requestedChannelId = input.channelId?.trim() || null;
  const requestedAccountId = input.telegramUserAccountId?.trim() || null;
  if (
    !['WORKSPACE', 'CHANNEL'].includes(input.scope) ||
    (input.scope === 'CHANNEL') !== Boolean(requestedChannelId)
  )
    throw new BadRequestException('Manual synchronization target is invalid');
  const section = input.section ?? 'PUBLIC_INFO';
  if (!['PUBLIC_INFO', 'BROADCAST_STATS', 'PUBLIC_INFO_AND_STATS'].includes(section))
    throw new BadRequestException('Manual synchronization section is invalid');
  const saveSelection = input.saveSelection === true;
  if ((saveSelection && input.scope !== 'CHANNEL') || (input.postLimit !== undefined &&
      (!saveSelection || !Number.isInteger(input.postLimit) || input.postLimit < 1 || input.postLimit > MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT)))
    throw new BadRequestException('Saved synchronization settings are invalid');
  const requestHash = createHash('sha256')
    .update(
      JSON.stringify({
        scope: input.scope,
        requestedChannelId,
        requestedAccountId,
        section: { PUBLIC_INFO: 'publicInfo', BROADCAST_STATS: 'broadcastStats', PUBLIC_INFO_AND_STATS: 'publicInfoAndStats' }[section],
        ...(saveSelection && { saveSelection, postLimit: input.postLimit ?? null }),
      }),
    )
    .digest('hex');

  return prisma.$transaction(async (tx) => {
    await acquirePostgresTransactionLock(
      tx,
      `telegram-manual-sync:${JSON.stringify([scope.workspaceId, scope.actorUserId])}`,
    );
    try {
      await assertMembership(tx, scope);
    } catch (error) {
      if (error instanceof ManualSyncAccessRevoked)
        throw new ForbiddenException(error.message);
      throw error;
    }
    const previous = await tx.telegramManualSyncOperation.findFirst({
      where: { ...scope, clientCommandId },
      select: { id: true, requestHash: true },
    });
    if (previous) {
      if (previous.requestHash !== requestHash)
        throw new ConflictException(
          'This synchronization command was accepted with different settings',
        );
      return previous.id;
    }
    // The same actor-scope lock covers distinct command IDs too; no
    // concurrent admission may overshoot the bounded active history.
    const active = await tx.telegramManualSyncOperation.findMany({
      where: {
        ...scope,
        cancelledAt: null,
        targets: { some: { status: { in: ['PENDING', 'RUNNING'] } } },
      },
      select: { id: true },
      take: MAX_ACTIVE_OPERATIONS,
    });
    if (active.length >= MAX_ACTIVE_OPERATIONS)
      throw new ConflictException(
        'Finish or cancel an active synchronization operation before starting another',
      );
    let requestedAccountTelegramUserId: string | null = null;
    if (requestedAccountId) {
      try {
        requestedAccountTelegramUserId = await assertRequestedAccount(
          tx,
          scope.workspaceId,
          requestedAccountId,
        );
      } catch (error) {
        if (error instanceof ManualSyncAccessRevoked)
          throw new BadRequestException(error.message);
        throw error;
      }
    }
    const targets = await freezeTargets(
      tx,
      scope.workspaceId,
      requestedChannelId,
      requestedAccountId,
      saveSelection,
    );
    const now = await dbClock(tx);
    const op = await tx.telegramManualSyncOperation.create({
      data: {
        ...scope,
        clientCommandId,
        requestHash,
        scope: input.scope,
        section,
        requestedChannelId,
        requestedAccountId,
        requestedAccountTelegramUserId,
        saveSelection,
        requestedPostLimit: input.postLimit,
        acceptedAt: now,
      },
      select: { id: true },
    });
    if (saveSelection && requestedChannelId) {
      await tx.telegramChannel.update({ where: { id: requestedChannelId, workspaceId: scope.workspaceId }, data: {
        syncIncludePublicInfo: section !== 'BROADCAST_STATS',
        syncIncludeChannelStats: section !== 'PUBLIC_INFO',
        syncIncludeInviteLinks: false, syncIncludeHistoricalPosts: false, syncIncludePostMetrics: false,
        syncIncludeOlderPosts: false, syncIncludeManagedPosts: false, syncIncludeAudienceSnapshot: false,
        postSyncLimit: input.postLimit,
      } });
    }
    if (targets.length)
      await tx.telegramManualSyncTarget.createMany({
        data: targets.flatMap((target) => (section === 'PUBLIC_INFO_AND_STATS' ? ['PUBLIC_INFO', 'BROADCAST_STATS'] as const : [section]).map((stage) => ({
          ...target,
          operationId: op.id,
          section: stage,
          operationSection: section,
          dueAt: stage === 'PUBLIC_INFO' ? now : null,
          statsDueAt: stage === 'BROADCAST_STATS' ? now : null,
          updatedAt: now,
        }))),
      });
    return op.id;
  });
}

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
      Array<ManualSyncClaim | { status: 'FAILED' }>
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
      ), candidate AS MATERIALIZED (
        SELECT "id" FROM (
          SELECT * FROM public_candidate UNION ALL SELECT * FROM stats_candidates
        ) lanes ORDER BY "dueAt", "id" LIMIT 1
      ), clock AS MATERIALIZED (
        SELECT "id", (clock_timestamp() AT TIME ZONE 'UTC') AS now FROM candidate
      )
      UPDATE "TelegramManualSyncTarget" target
      SET "status" = CASE WHEN target."attempts" >= ${MANUAL_SYNC_MAX_ATTEMPTS} THEN 'FAILED'::"TelegramManualSyncTargetStatus" ELSE 'RUNNING'::"TelegramManualSyncTargetStatus" END,
        "dueAt" = CASE WHEN target."section" = 'PUBLIC_INFO' AND target."attempts" < ${MANUAL_SYNC_MAX_ATTEMPTS} THEN clock.now + (${CLAIM_MS}::double precision * INTERVAL '1 millisecond') ELSE NULL END,
        "statsDueAt" = CASE WHEN target."section" = 'BROADCAST_STATS' AND target."attempts" < ${MANUAL_SYNC_MAX_ATTEMPTS} THEN clock.now + (${CLAIM_MS}::double precision * INTERVAL '1 millisecond') ELSE NULL END,
        "claimToken" = CASE WHEN target."attempts" >= ${MANUAL_SYNC_MAX_ATTEMPTS} THEN NULL ELSE ${claimToken}::uuid END,
        "attempts" = CASE WHEN target."attempts" >= ${MANUAL_SYNC_MAX_ATTEMPTS} THEN target."attempts" ELSE target."attempts" + 1 END,
        "result" = CASE WHEN target."attempts" >= ${MANUAL_SYNC_MAX_ATTEMPTS} THEN jsonb_build_object('code','RETRY_EXHAUSTED','reason',CASE WHEN target."section"='BROADCAST_STATS' THEN 'Could not refresh broadcast statistics.' ELSE 'Could not refresh channel information.' END) ELSE target."result" END,
        "updatedAt" = clock.now
      FROM clock, "TelegramManualSyncOperation" operation
      WHERE target."id" = clock."id" AND operation."id" = target."operationId"
      RETURNING target."id", target."operationId", target."channelId", target."channelTitle",
        target."expectedChatId", target."expectedUsername", target."status", target."section", target."operationSection",
        COALESCE(target."dueAt", target."statsDueAt") AS "dueAt",
        target."claimToken", target."attempts", operation."workspaceId", operation."actorUserId",
        operation."requestedAccountId", operation."requestedAccountTelegramUserId"
    `;
    if (!row) return null;
    if (row.status === 'RUNNING') return row;
  }
  return null;
}

/**
 * Lock in operation → target order, matching cancellation. The operation
 * SHARE lock allows concurrent independent targets but prevents cancellation
 * from committing while an accepted effect transaction is in flight.
 */
async function lockCurrentClaim(
  tx: Prisma.TransactionClient,
  claim: ManualSyncClaim,
) {
  const [operation] = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "TelegramManualSyncOperation"
    WHERE "id" = ${claim.operationId} AND "workspaceId" = ${claim.workspaceId}
      AND "actorUserId" = ${claim.actorUserId} AND "cancelledAt" IS NULL
      AND "section" = ${claim.operationSection ?? claim.section}::"TelegramManualSyncSection"
      AND "requestedAccountId" IS NOT DISTINCT FROM ${claim.requestedAccountId}
      AND "requestedAccountTelegramUserId" IS NOT DISTINCT FROM ${claim.requestedAccountTelegramUserId}
    FOR SHARE
  `;
  if (!operation) throw new ManualSyncClaimLost();
  const [target] = await tx.$queryRaw<
    {
      dueAt: Date;
      expectedChatId: string | null;
      expectedUsername: string | null;
      attempts: number;
    }[]
  >`
    SELECT COALESCE("dueAt", "statsDueAt") AS "dueAt", "expectedChatId", "expectedUsername", "attempts" FROM "TelegramManualSyncTarget"
    WHERE "id" = ${claim.id} AND "operationId" = ${claim.operationId}
      AND "channelId" = ${claim.channelId} AND "status" = 'RUNNING' AND "claimToken" = ${claim.claimToken}::uuid
      AND "section" = ${claim.section}::"TelegramManualSyncSection"
      AND "operationSection" = ${claim.operationSection ?? claim.section}::"TelegramManualSyncSection"
    FOR UPDATE
  `;
  if (
    !target ||
    target.expectedChatId !== claim.expectedChatId ||
    target.expectedUsername !== claim.expectedUsername ||
    target.attempts !== claim.attempts
  )
    throw new ManualSyncClaimLost();
  return target.dueAt;
}

async function ensureLiveClock(tx: Prisma.TransactionClient, dueAt: Date) {
  const now = await dbClock(tx);
  if (dueAt <= now) throw new ManualSyncClaimLost();
  return now;
}

/** Must run in the same short transaction as every durable domain write. */
export async function assertManualSyncLive(
  tx: Prisma.TransactionClient,
  claim: ManualSyncClaim,
): Promise<Date> {
  const dueAt = await lockCurrentClaim(tx, claim);
  await assertMembership(tx, claim);
  if (claim.requestedAccountId)
    await assertRequestedAccount(
      tx,
      claim.workspaceId,
      claim.requestedAccountId,
      claim.requestedAccountTelegramUserId,
    );
  const [channel] = await tx.$queryRaw<{ telegramChatId: string | null }[]>`
    SELECT "telegramChatId" FROM "TelegramChannel"
    WHERE "id" = ${claim.channelId} AND "workspaceId" = ${claim.workspaceId}
      AND "isActive" = TRUE AND "archivedAt" IS NULL
    FOR NO KEY UPDATE
  `;
  // A username can be reassigned to another Telegram channel. Keep the
  // historical target, but never resolve it without a frozen canonical ID.
  const canonicalChatId = normalizeTelegramChannelId(claim.expectedChatId);
  if (
    !channel ||
    !canonicalChatId ||
    !/^[1-9]\d*$/.test(canonicalChatId) ||
    channel.telegramChatId !== claim.expectedChatId
  )
    throw new ManualSyncAccessRevoked('Channel identity or access changed');
  const admin = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT "id" FROM "TelegramChannelAdminLink"
    WHERE "workspaceId" = ${claim.workspaceId} AND "telegramChannelId" = ${claim.channelId}
      ${claim.requestedAccountId ? Prisma.sql`AND "telegramUserAccountIntegrationId" = ${claim.requestedAccountId}` : Prisma.empty}
    ORDER BY "id" LIMIT 1 FOR SHARE
  `);
  if (!admin.length)
    throw new ManualSyncAccessRevoked('Channel administration access changed');
  return ensureLiveClock(tx, dueAt);
}

export async function checkpointManualSyncTarget(
  tx: Prisma.TransactionClient,
  claim: ManualSyncClaim,
  outcome: ManualSyncOutcome,
): Promise<void> {
  if (outcome.refundAttempt !== undefined && outcome.status !== 'PENDING')
    throw new RangeError(
      'A manual synchronization attempt can only be refunded on defer',
    );
  const dueAt = await lockCurrentClaim(tx, claim);
  // A successful/partial effect must have called assertManualSyncLive in
  // this transaction before any domain writes. Do not recheck its metadata
  // after the authorized channel projection.
  if (outcome.status === 'SUCCESS' || outcome.status === 'PARTIAL')
    await assertMembership(tx, claim);
  const now = await ensureLiveClock(tx, dueAt);
  const exhausted =
    outcome.status === 'PENDING' &&
    !outcome.refundAttempt &&
    claim.attempts >= MANUAL_SYNC_MAX_ATTEMPTS;
  const status = exhausted ? 'FAILED' : outcome.status;
  const delay = outcome.retryAfterMs ?? 30_000;
  if (
    status === 'PENDING' &&
    (!Number.isSafeInteger(delay) ||
      delay < 1000 ||
      delay > MANUAL_SYNC_MAX_RETRY_MS)
  )
    throw new RangeError('Invalid manual synchronization retry interval');
  if (
    outcome.result !== undefined &&
    Buffer.byteLength(JSON.stringify(outcome.result), 'utf8') > 4096
  )
    throw new RangeError('Manual synchronization result is too large');
  const newDue = status === 'PENDING' ? new Date(now.getTime() + delay) : null;
  const updated = await tx.telegramManualSyncTarget.updateMany({
    where: {
      id: claim.id,
      operationId: claim.operationId,
      status: 'RUNNING',
      claimToken: claim.claimToken,
      section: claim.section,
      ...(claim.section === 'PUBLIC_INFO'
        ? { dueAt: { gt: now } }
        : { statsDueAt: { gt: now } }),
    },
    data: {
      status,
      dueAt: claim.section === 'PUBLIC_INFO' ? newDue : null,
      statsDueAt: claim.section === 'BROADCAST_STATS' ? newDue : null,
      claimToken: null,
      ...(outcome.refundAttempt ? { attempts: { decrement: 1 } } : {}),
      result: exhausted
        ? {
            code: 'RETRY_EXHAUSTED',
            reason: 'Could not refresh channel information.',
          }
        : (outcome.result ?? Prisma.DbNull),
      updatedAt: now,
    },
  });
  if (updated.count !== 1) throw new ManualSyncClaimLost();
}

/** Persist an account-scoped read quota observation before releasing its claim.
 * Use a fresh short transaction; this path acquires the account lock directly.
 */
export async function recordManualSyncAccountCooldown(
  tx: Prisma.TransactionClient,
  claim: ManualSyncClaim,
  accountId: string,
  expectedTelegramUserId: string,
  retryAfterMs: number,
): Promise<Date> {
  if (!Number.isSafeInteger(retryAfterMs) || retryAfterMs < 1_000)
    throw new RangeError('Invalid manual synchronization cooldown');
  const dueAt = await lockCurrentClaim(tx, claim);
  await assertMembership(tx, claim);
  if (
    !/^[1-9]\d*$/.test(expectedTelegramUserId) ||
    (claim.requestedAccountId &&
      (accountId !== claim.requestedAccountId ||
        expectedTelegramUserId !== claim.requestedAccountTelegramUserId))
  )
    throw new ManualSyncAccessRevoked('Telegram account identity changed');
  const [account] = await tx.$queryRaw<{ manualSyncRetryAfter: Date | null }[]>`
    SELECT "manualSyncRetryAfter" FROM "TelegramUserAccountIntegration"
    WHERE "id" = ${accountId} AND "workspaceId" = ${claim.workspaceId}
      AND "telegramUserId" = ${expectedTelegramUserId}
      AND "isActive" = TRUE AND "status" = 'connected'
    FOR NO KEY UPDATE
  `;
  if (!account)
    throw new ManualSyncAccessRevoked('Telegram account identity changed');
  // This is an account quota observation, not a channel projection. Lock
  // the exact scoped admin association, without a channel update lock.
  const channelId = normalizeTelegramChannelId(claim.expectedChatId);
  const admins = await tx.$queryRaw<{ id: string }[]>`
    SELECT link."id" FROM "TelegramChannelAdminLink" link
    JOIN "TelegramChannel" channel ON channel."id" = link."telegramChannelId"
    WHERE link."workspaceId" = ${claim.workspaceId} AND channel."workspaceId" = ${claim.workspaceId}
      AND link."telegramChannelId" = ${claim.channelId} AND link."telegramUserAccountIntegrationId" = ${accountId}
      AND channel."isActive" = TRUE AND channel."archivedAt" IS NULL
      AND channel."telegramChatId" = ${claim.expectedChatId}
    FOR SHARE OF link
  `;
  if (!channelId || !/^[1-9]\d*$/.test(channelId) || !admins.length)
    throw new ManualSyncAccessRevoked('Channel administration access changed');
  const now = await ensureLiveClock(tx, dueAt);
  const retryAfter = new Date(now.getTime() + retryAfterMs);
  if (!Number.isFinite(retryAfter.getTime()))
    throw new RangeError('Invalid manual synchronization cooldown');
  if (
    account.manualSyncRetryAfter &&
    account.manualSyncRetryAfter >= retryAfter
  )
    return account.manualSyncRetryAfter;
  // A raw metadata-only write deliberately leaves credential updatedAt and
  // all Telegram session/provider fields unchanged.
  const changed = await tx.$executeRaw`
    UPDATE "TelegramUserAccountIntegration"
    SET "manualSyncRetryAfter" = ${retryAfter}
    WHERE "id" = ${accountId} AND "workspaceId" = ${claim.workspaceId}
      AND "telegramUserId" = ${expectedTelegramUserId}
  `;
  if (changed !== 1)
    throw new ManualSyncAccessRevoked('Telegram account identity changed');
  return retryAfter;
}

export async function cancelManualSync(
  prisma: PrismaService,
  scope: ManualSyncScope,
  operationId: string,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    try {
      await assertMembership(tx, scope);
    } catch (error) {
      if (error instanceof ManualSyncAccessRevoked)
        throw new ForbiddenException(error.message);
      throw error;
    }
    const [operation] = await tx.$queryRaw<
      { id: string; cancelledAt: Date | null }[]
    >`
      SELECT "id", "cancelledAt" FROM "TelegramManualSyncOperation"
      WHERE "id" = ${operationId} AND "workspaceId" = ${scope.workspaceId} AND "actorUserId" = ${scope.actorUserId}
      FOR UPDATE
    `;
    if (!operation)
      throw new NotFoundException('Synchronization operation not found');
    if (operation.cancelledAt) return;
    const now = await dbClock(tx);
    const cancelled = await tx.telegramManualSyncTarget.updateMany({
      where: { operationId, status: { in: ['PENDING', 'RUNNING'] } },
      data: {
        status: 'CANCELLED',
        dueAt: null,
        statsDueAt: null,
        claimToken: null,
        updatedAt: now,
      },
    });
    if (cancelled.count)
      await tx.telegramManualSyncOperation.update({
        where: { id: operationId },
        data: { cancelledAt: now },
      });
  });
}
