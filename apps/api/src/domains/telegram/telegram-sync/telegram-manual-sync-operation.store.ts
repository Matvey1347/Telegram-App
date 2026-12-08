import { MANUAL_SYNC_MAX_ATTEMPTS } from './telegram-manual-sync-claim-store';
export {
  MANUAL_SYNC_MAX_ATTEMPTS,
  nextManualSyncDue,
  claimManualSyncTarget,
} from './telegram-manual-sync-claim-store';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import type {
  TelegramManualSyncSection,
  TelegramManualSyncStage,
} from '@telegram-system/shared';
import { MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT } from '@telegram-system/shared';

export type ManualSyncSection = TelegramManualSyncStage;
const MANUAL_SYNC_STAGES: TelegramManualSyncStage[] = [
  'PUBLIC_INFO',
  'INVITE_LINKS',
  'HISTORICAL_POSTS',
  'POST_METRICS',
  'OLDER_METRICS',
  'BROADCAST_STATS',
  'MANAGED_POSTS',
  'AUDIENCE_SNAPSHOT',
];
export type ManualSyncScope = { workspaceId: string; actorUserId: string };
export type ManualSyncAdmission = {
  clientCommandId: string;
  scope: 'WORKSPACE' | 'CHANNEL';
  section?: TelegramManualSyncSection;
  sections?: TelegramManualSyncStage[];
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
  postLimit?: number | null;
  postsFrom?: Date | null;
  inviteLinksCreatedFrom?: Date | null;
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

export const MANUAL_SYNC_MAX_RETRY_MS = 7 * 24 * 60 * 60_000;
const MAX_TARGETS = 1_000;
const MAX_ACTIVE_OPERATIONS = 3;

export const manualSyncOperationSelect = {
  id: true,
  clientCommandId: true,
  scope: true,
  section: true,
  requestedChannelId: true,
  saveSelection: true,
  requestedPostLimit: true,
  selectedSections: true,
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
      channel."telegramChatId" AS "expectedChatId", channel."username" AS "expectedUsername", GREATEST(1, LEAST(${MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT}, channel."postSyncLimit")) AS "postLimit", channel."postsSyncFrom" AS "postsFrom", channel."inviteLinksSyncFrom" AS "inviteLinksCreatedFrom"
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
  const stages =
    section === 'PUBLIC_INFO_AND_STATS'
      ? (['PUBLIC_INFO', 'BROADCAST_STATS'] as ManualSyncSection[])
      : section === 'SELECTION'
        ? MANUAL_SYNC_STAGES.filter((stage) => input.sections?.includes(stage))
        : MANUAL_SYNC_STAGES.filter((stage) => stage === section);
  if (
    !stages.length ||
    (section === 'SELECTION'
      ? stages.length < 2 || stages.length !== input.sections?.length
      : input.sections !== undefined)
  )
    throw new BadRequestException('Manual synchronization section is invalid');
  const saveSelection = input.saveSelection === true;
  if (
    (saveSelection && input.scope !== 'CHANNEL') ||
    (input.postLimit !== undefined &&
      (!saveSelection ||
        !Number.isInteger(input.postLimit) ||
        input.postLimit < 1 ||
        input.postLimit > MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT))
  )
    throw new BadRequestException('Saved synchronization settings are invalid');
  const requestHash = createHash('sha256')
    .update(
      JSON.stringify({
        scope: input.scope,
        requestedChannelId,
        requestedAccountId,
        section: {
          PUBLIC_INFO: 'publicInfo',
          BROADCAST_STATS: 'broadcastStats',
          PUBLIC_INFO_AND_STATS: 'publicInfoAndStats',
          POST_METRICS: 'postMetrics',
          HISTORICAL_POSTS: 'historicalPosts',
          AUDIENCE_SNAPSHOT: 'audienceSnapshot',
          INVITE_LINKS: 'inviteLinks',
          MANAGED_POSTS: 'managedPosts',
          OLDER_METRICS: 'olderMetrics',
          SELECTION: 'selection',
        }[section],
        ...(section === 'SELECTION' && { sections: stages }),
        ...(saveSelection && {
          saveSelection,
          postLimit: input.postLimit ?? null,
        }),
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
        ...(section === 'SELECTION' && { selectedSections: stages }),
        acceptedAt: now,
      },
      select: { id: true },
    });
    if (saveSelection && requestedChannelId) {
      await tx.telegramChannel.update({
        where: { id: requestedChannelId, workspaceId: scope.workspaceId },
        data: {
          syncIncludePublicInfo: stages.includes('PUBLIC_INFO'),
          syncIncludeChannelStats: stages.includes('BROADCAST_STATS'),
          syncIncludeInviteLinks: stages.includes('INVITE_LINKS'),
          syncIncludeHistoricalPosts: stages.includes('HISTORICAL_POSTS'),
          syncIncludePostMetrics: stages.includes('POST_METRICS'),
          syncIncludeOlderPosts: stages.includes('OLDER_METRICS'),
          syncIncludeManagedPosts: stages.includes('MANAGED_POSTS'),
          syncIncludeAudienceSnapshot: stages.includes('AUDIENCE_SNAPSHOT'),
          postSyncLimit: input.postLimit,
        },
      });
    }
    if (targets.length)
      await tx.telegramManualSyncTarget.createMany({
        data: targets.flatMap((target) =>
          stages.map((stage, index) => {
            const blockedBySection =
              section === 'SELECTION' && index > 0 ? stages[index - 1] : null;
            return {
              ...target,
              operationId: op.id,
              section: stage,
              operationSection: section,
              postLimit: input.postLimit ?? target.postLimit,
              blockedBySection,
              dueAt: !blockedBySection && stage === 'PUBLIC_INFO' ? now : null,
              statsDueAt:
                !blockedBySection && stage === 'BROADCAST_STATS' ? now : null,
              metricsDueAt:
                !blockedBySection &&
                stage !== 'PUBLIC_INFO' &&
                stage !== 'BROADCAST_STATS'
                  ? now
                  : null,
              updatedAt: now,
            };
          }),
        ),
      });
    return op.id;
  });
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
      postLimit: number | null;
      postsFrom: Date | null;
      inviteLinksCreatedFrom: Date | null;
    }[]
  >`
    SELECT COALESCE("dueAt", "statsDueAt", "metricsDueAt") AS "dueAt", "expectedChatId", "expectedUsername", "attempts", "postLimit", "postsFrom", "inviteLinksCreatedFrom" FROM "TelegramManualSyncTarget"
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
    target.attempts !== claim.attempts ||
    (claim.postLimit !== undefined && target.postLimit !== claim.postLimit) ||
    (claim.postsFrom !== undefined &&
      (claim.postsFrom?.getTime() ?? null) !==
        (target.postsFrom?.getTime() ?? null)) ||
    (claim.inviteLinksCreatedFrom !== undefined &&
      (claim.inviteLinksCreatedFrom?.getTime() ?? null) !==
        (target.inviteLinksCreatedFrom?.getTime() ?? null))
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
  channelLockNowait = false,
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
    FOR NO KEY UPDATE ${channelLockNowait ? Prisma.sql`NOWAIT` : Prisma.empty}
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

export async function checkpointManualSyncProgress(
  tx: Prisma.TransactionClient,
  claim: ManualSyncClaim,
  progress: Prisma.InputJsonValue,
) {
  const now = await ensureLiveClock(tx, await lockCurrentClaim(tx, claim));
  const changed = await tx.telegramManualSyncTarget.updateMany({
    where: {
      id: claim.id,
      operationId: claim.operationId,
      status: 'RUNNING',
      claimToken: claim.claimToken,
      metricsDueAt: { gt: now },
    },
    data: { result: progress, updatedAt: now },
  });
  if (changed.count !== 1) throw new ManualSyncClaimLost();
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
  let status = exhausted ? 'FAILED' : outcome.status;
  let preservedProgress: Record<string, unknown> | undefined;
  if (
    (claim.section === 'POST_METRICS' ||
      claim.section === 'HISTORICAL_POSTS' ||
      claim.section === 'INVITE_LINKS' ||
      claim.section === 'MANAGED_POSTS') &&
    (status === 'FAILED' || status === 'PENDING')
  ) {
    const previous = await tx.telegramManualSyncTarget.findUnique({
      where: { id: claim.id },
      select: { result: true },
    });
    const progress =
      previous?.result &&
      typeof previous.result === 'object' &&
      !Array.isArray(previous.result)
        ? previous.result
        : undefined;
    if (
      (typeof progress?.processedPosts === 'number' &&
        progress.processedPosts > 0) ||
      (typeof progress?.pointsUpserted === 'number' &&
        progress.pointsUpserted > 0) ||
      (typeof progress?.processedLinks === 'number' &&
        progress.processedLinks > 0)
    ) {
      preservedProgress = progress;
      if (status === 'FAILED') status = 'PARTIAL';
    }
  }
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
  const dueField =
    claim.section === 'PUBLIC_INFO'
      ? 'dueAt'
      : claim.section === 'BROADCAST_STATS'
        ? 'statsDueAt'
        : 'metricsDueAt';
  const updated = await tx.telegramManualSyncTarget.updateMany({
    where: {
      id: claim.id,
      operationId: claim.operationId,
      status: 'RUNNING',
      claimToken: claim.claimToken,
      section: claim.section,
      [dueField]: { gt: now },
    },
    data: {
      status,
      dueAt: dueField === 'dueAt' ? newDue : null,
      statsDueAt: dueField === 'statsDueAt' ? newDue : null,
      metricsDueAt: dueField === 'metricsDueAt' ? newDue : null,
      claimToken: null,
      ...(outcome.refundAttempt ? { attempts: { decrement: 1 } } : {}),
      result: preservedProgress
        ? {
            ...preservedProgress,
            ...(outcome.result &&
            typeof outcome.result === 'object' &&
            !Array.isArray(outcome.result)
              ? outcome.result
              : {}),
            ...(exhausted && {
              code: 'RETRY_EXHAUSTED',
              reason: 'Could not complete the metrics observation.',
            }),
          }
        : exhausted
          ? {
              code: 'RETRY_EXHAUSTED',
              reason: 'Could not refresh channel information.',
            }
          : (outcome.result ?? Prisma.DbNull),
      updatedAt: now,
    },
  });
  if (updated.count !== 1) throw new ManualSyncClaimLost();
  if (status !== 'PENDING' && claim.operationSection === 'SELECTION')
    await tx.$executeRaw`
      UPDATE "TelegramManualSyncTarget" SET "blockedBySection"=NULL,
        "dueAt"=CASE WHEN section='PUBLIC_INFO' THEN ${now}::timestamp ELSE NULL END,
        "statsDueAt"=CASE WHEN section='BROADCAST_STATS' THEN ${now}::timestamp ELSE NULL END,
        "metricsDueAt"=CASE WHEN section NOT IN ('PUBLIC_INFO','BROADCAST_STATS') THEN ${now}::timestamp ELSE NULL END,
        "updatedAt"=${now}::timestamp
      WHERE "operationId"=${claim.operationId} AND "channelId"=${claim.channelId}
        AND "blockedBySection"=${claim.section}::"TelegramManualSyncSection" AND status='PENDING'`;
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
        metricsDueAt: null,
        blockedBySection: null,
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
