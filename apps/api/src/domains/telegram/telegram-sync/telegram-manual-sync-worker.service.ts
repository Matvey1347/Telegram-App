import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import {
  HttpException,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import { TelegramChannelDataType, type Prisma } from '@prisma/client';
import { getTelegramFloodWaitSeconds } from '@api/telegram/shared/mtproto/telegram-session-errors';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramManagedPostRemoteSyncService } from '../telegram-channels/telegram-managed-post-remote-sync.service';
import { TelegramInviteSyncService } from '../telegram-channels/telegram-invite-sync.service';
import { TelegramChannelAnalyticsService } from '../telegram-channels/telegram-channel-analytics.service';
import { TelegramPostMetricsService } from '../telegram-channels/telegram-post-metrics.service';
import { TelegramBroadcastStatsService } from '../telegram-channels/telegram-broadcast-stats.service';
import { TelegramChannelAccessService } from '../telegram-channels/telegram-channel-access.service';
import { TelegramChannelHistoricalSyncService } from '../telegram-channels/telegram-channel-historical-sync.service';
import { PublicInfoAccountRateLimit } from '../telegram-channels/telegram-public-info-observation';
import { readTelegramImportClock } from '../telegram-channels/telegram-import-operation-time';
import { TelegramImportDueWorker } from '../telegram-channels/telegram-import-due-worker';
import {
  assertManualSyncLive,
  checkpointManualSyncTarget,
  checkpointManualSyncProgress,
  claimManualSyncTarget,
  MANUAL_SYNC_MAX_ATTEMPTS,
  MANUAL_SYNC_MAX_RETRY_MS,
  ManualSyncAccessRevoked,
  ManualSyncClaimLost,
  nextManualSyncDue,
  recordManualSyncAccountCooldown,
  type ManualSyncClaim,
} from './telegram-manual-sync-operation.store';

const EXECUTION_LIMIT_MS = 45_000;
const STATS_EXECUTION_LIMIT_MS = 90_000;

function accountRetryAfter(source: {
  manualSyncRetryAfter?: Date | null;
  publicChannelImportRetryAfter?: Date | null;
}) {
  return Math.max(
    source.manualSyncRetryAfter?.getTime() ?? 0,
    source.publicChannelImportRetryAfter?.getTime() ?? 0,
  );
}

class ManualSyncReadDeferred extends Error {
  constructor(readonly retryAfterMs: number) {
    super('Telegram source is cooling down');
  }
}

@Injectable()
export class TelegramManualSyncWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(TelegramManualSyncWorker.name);
  private stopped = false;
  private readonly due = new TelegramImportDueWorker(
    () => this.processNext(),
    () => nextManualSyncDue(this.prisma),
    () =>
      this.logger.warn(
        'Manual channel synchronization queue temporarily unavailable',
      ),
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {}

  onApplicationBootstrap() {
    if (!isLocalTelegramBotRuntime()) this.due.start();
  }
  onApplicationShutdown() {
    this.stopped = true;
    this.due.stop();
  }
  wake() {
    if (!isLocalTelegramBotRuntime()) this.due.wake();
  }

  async processNext() {
    if (this.stopped || isLocalTelegramBotRuntime()) return false;
    const claim = await claimManualSyncTarget(this.prisma);
    if (!claim) return false;
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    try {
      if (claim.attempts > MANUAL_SYNC_MAX_ATTEMPTS)
        throw new Error('Manual sync attempts exhausted');
      await Promise.race([
        this.execute(claim, controller.signal),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => {
              controller.abort();
              reject(new Error('Manual sync observation deadline exceeded'));
            },
            claim.section === 'BROADCAST_STATS' ||
              claim.section === 'POST_METRICS' ||
              claim.section === 'HISTORICAL_POSTS' ||
              claim.section === 'INVITE_LINKS' ||
              claim.section === 'MANAGED_POSTS'
              ? STATS_EXECUTION_LIMIT_MS
              : EXECUTION_LIMIT_MS,
          );
          timer.unref?.();
        }),
      ]);
    } catch (error) {
      if (!(error instanceof ManualSyncClaimLost))
        await this.recordFailure(claim, error);
    } finally {
      if (timer) clearTimeout(timer);
    }
    return true;
  }

  private async execute(claim: ManualSyncClaim, signal: AbortSignal) {
    const checkActive = () => {
      if (signal.aborted || this.stopped) throw new ManualSyncClaimLost();
    };
    if (claim.section === 'AUDIENCE_SNAPSHOT') {
      const contextId = ContextIdFactory.create();
      this.moduleRef.registerRequestByContextId(
        {
          headers: { 'x-workspace-id': claim.workspaceId },
          user: { sub: claim.actorUserId },
        },
        contextId,
      );
      const analytics = await this.moduleRef.resolve(
        TelegramChannelAnalyticsService,
        contextId,
        { strict: false },
      );
      await this.prisma.$transaction(
        async (tx) => {
          checkActive();
          await analytics.createAudienceSnapshot(claim.channelId, 'sync', tx);
          checkActive();
          await assertManualSyncLive(tx, claim, true);
          await checkpointManualSyncTarget(tx, claim, {
            status: 'SUCCESS',
            result: { snapshotsCreated: 1 },
          });
        },
        { isolationLevel: 'RepeatableRead' },
      );
      return;
    }
    // The network read is outside the transaction. Its eventual response can
    // commit only through the exact live claim in the observation transaction.
    const beforeRemote = async (sourceId?: string) =>
      this.prisma.$transaction(async (tx) => {
        checkActive();
        const now = await assertManualSyncLive(tx, claim);
        if (sourceId) {
          const source = await tx.telegramUserAccountIntegration.findFirst({
            where: {
              id: sourceId,
              workspaceId: claim.workspaceId,
              isActive: true,
              status: 'connected',
              channelAdminLinks: {
                some: {
                  workspaceId: claim.workspaceId,
                  telegramChannelId: claim.channelId,
                },
              },
            },
            select: {
              manualSyncRetryAfter: true,
              publicChannelImportRetryAfter: true,
            },
          });
          if (!source) throw new ManualSyncAccessRevoked();
          const retryAt = accountRetryAfter(source);
          if (retryAt > now.getTime())
            throw new ManualSyncReadDeferred(retryAt - now.getTime());
        }
        checkActive();
        return now;
      });
    const now = await beforeRemote();
    const channel = await this.prisma.telegramChannel.findFirst({
      where: {
        id: claim.channelId,
        workspaceId: claim.workspaceId,
        isActive: true,
        archivedAt: null,
      },
      select: {
        id: true,
        username: true,
        telegramChatId: true,
        adminLinks: {
          where: {
            workspaceId: claim.workspaceId,
            telegramUserAccountIntegration: {
              workspaceId: claim.workspaceId,
              isActive: true,
              status: 'connected',
            },
          },
          select: {
            telegramUserAccountIntegrationId: true,
            telegramUserAccountIntegration: {
              select: {
                telegramUserId: true,
                manualSyncRetryAfter: true,
                publicChannelImportRetryAfter: true,
              },
            },
          },
          orderBy: { telegramUserAccountIntegrationId: 'asc' },
        },
      },
    });
    if (!channel) throw new ManualSyncAccessRevoked();
    const applicable = channel.adminLinks.filter(
      ({
        telegramUserAccountIntegrationId: id,
        telegramUserAccountIntegration: source,
      }) =>
        /^[1-9]\d*$/.test(source.telegramUserId ?? '') &&
        (!claim.requestedAccountId ||
          (id === claim.requestedAccountId &&
            source.telegramUserId === claim.requestedAccountTelegramUserId)),
    );
    if (!applicable.length) throw new ManualSyncAccessRevoked();
    const eligible = applicable.filter(
      ({ telegramUserAccountIntegration: source }) =>
        accountRetryAfter(source) <= now.getTime(),
    );
    if (!eligible.length) {
      const earliest = Math.min(
        ...applicable.map(({ telegramUserAccountIntegration: source }) =>
          accountRetryAfter(source),
        ),
      );
      throw new ManualSyncReadDeferred(earliest - now.getTime());
    }
    const allowedAccountIds = new Set(
      eligible.map(
        ({ telegramUserAccountIntegrationId }) =>
          telegramUserAccountIntegrationId,
      ),
    );
    const contextId = ContextIdFactory.create();
    this.moduleRef.registerRequestByContextId(
      {
        headers: { 'x-workspace-id': claim.workspaceId },
        user: { sub: claim.actorUserId },
      },
      contextId,
    );
    const access = await this.moduleRef.resolve(
      TelegramChannelAccessService,
      contextId,
      { strict: false },
    );
    if (claim.section === 'BROADCAST_STATS') {
      const stats = await this.moduleRef.resolve(
        TelegramBroadcastStatsService,
        contextId,
        { strict: false },
      );
      const preferred =
        claim.requestedAccountId ??
        (await access.bestMtprotoAccountId(
          claim.workspaceId,
          claim.channelId,
          TelegramChannelDataType.STATS,
        ));
      const candidateIds = [
        ...new Set([
          ...(preferred && allowedAccountIds.has(preferred) ? [preferred] : []),
          ...allowedAccountIds,
        ]),
      ].slice(0, 5);
      if (!candidateIds.length) throw new ManualSyncAccessRevoked();
      await this.executeStats(
        claim,
        stats,
        candidateIds,
        async (id) => {
          await beforeRemote(id);
        },
        checkActive,
      );
      return;
    }
    if (claim.section === 'OLDER_METRICS') {
      const metrics = await this.moduleRef.resolve(
        TelegramPostMetricsService,
        contextId,
        { strict: false },
      );
      const result = await metrics.syncOlderPostsMetricsBackfillForWorkspace(
        claim.workspaceId,
        claim.channelId,
        { telegramUserAccountId: claim.requestedAccountId ?? undefined },
      );
      await this.prisma.$transaction(async (tx) => {
        checkActive();
        await assertManualSyncLive(tx, claim);
        await checkpointManualSyncTarget(tx, claim, {
          status: 'SUCCESS',
          result: {
            processedPosts: result.syncedPosts,
            reason: result.message,
          },
        });
      });
      return;
    }
    if (
      claim.section === 'HISTORICAL_POSTS' ||
      claim.section === 'MANAGED_POSTS' ||
      claim.section === 'INVITE_LINKS' ||
      claim.section === 'POST_METRICS'
    ) {
      const preferred =
        claim.requestedAccountId ??
        (await access.bestMtprotoAccountId(
          claim.workspaceId,
          claim.channelId,
          claim.section === 'INVITE_LINKS'
            ? TelegramChannelDataType.INVITE_LINKS
            : TelegramChannelDataType.POSTS,
        ));
      const sourceId =
        preferred && allowedAccountIds.has(preferred)
          ? preferred
          : [...allowedAccountIds][0];
      if (!sourceId || !claim.expectedChatId)
        throw new ManualSyncAccessRevoked();
      const assertSource = (id: string) => {
        if (id !== sourceId) throw new ManualSyncAccessRevoked();
      };
      const guard = {
        signal,
        expectedChatId: claim.expectedChatId,
        beforeRemote: async (id: string) => {
          assertSource(id);
          await beforeRemote(id);
        },
        assertLive: async (tx: Prisma.TransactionClient, id: string) => {
          checkActive();
          assertSource(id);
          await assertManualSyncLive(tx, claim, true);
          await this.assertSources(tx, claim, [id]);
        },
      };
      if (claim.section === 'MANAGED_POSTS') {
        const managed = await this.moduleRef.resolve(
          TelegramManagedPostRemoteSyncService,
          contextId,
          { strict: false },
        );
        await managed.syncManagedPosts(
          claim.actorUserId,
          claim.channelId,
          undefined,
          {
            ...guard,
            sourceId,
            onChunkCommitted: (tx, progress) => {
              checkActive();
              return checkpointManualSyncProgress(tx, claim, progress);
            },
            onCommitted: (tx, result) => {
              checkActive();
              return checkpointManualSyncTarget(tx, claim, {
                status: 'SUCCESS',
                result: {
                  ...result,
                  processedPosts: result.checked,
                  changedPosts: result.updated + result.importedScheduled,
                },
              });
            },
          },
        );
        return;
      }
      if (claim.section === 'INVITE_LINKS') {
        const invites = await this.moduleRef.resolve(
          TelegramInviteSyncService,
          contextId,
          { strict: false },
        );
        await invites.syncInviteLinksForWorkspace(
          claim.workspaceId,
          claim.channelId,
          sourceId,
          {
            ...guard,
            createdFrom: claim.inviteLinksCreatedFrom,
            onChunkCommitted: (tx, progress) => {
              checkActive();
              return checkpointManualSyncProgress(tx, claim, progress);
            },
            onCommitted: (tx, progress, partial) => {
              checkActive();
              return checkpointManualSyncTarget(tx, claim, {
                status: partial ? 'PARTIAL' : 'SUCCESS',
                result: {
                  ...progress,
                  reason: partial
                    ? 'Some invite counters or administrators could not be verified.'
                    : null,
                },
              });
            },
          },
        );
        return;
      }
      if (claim.section === 'HISTORICAL_POSTS') {
        const historical = await this.moduleRef.resolve(
          TelegramChannelHistoricalSyncService,
          contextId,
          { strict: false },
        );
        await historical.syncHistoricalPostsForWorkspace(
          claim.workspaceId,
          claim.channelId,
          {
            telegramUserAccountId: sourceId,
            syncPosts: true,
            syncInviteLinks: false,
            postLimit: claim.postLimit ?? undefined,
          },
          {
            ...guard,
            postsFrom: claim.postsFrom,
            onChunkCommitted: (tx, points) => {
              checkActive();
              return checkpointManualSyncProgress(tx, claim, {
                pointsUpserted: points,
              });
            },
            onCommitted: (tx, points) => {
              checkActive();
              return checkpointManualSyncTarget(tx, claim, {
                status: 'SUCCESS',
                result: { pointsUpserted: points },
              });
            },
          },
        );
        return;
      }
      const metrics = await this.moduleRef.resolve(
        TelegramPostMetricsService,
        contextId,
        { strict: false },
      );
      await metrics.syncPostsMetricsForWorkspace(
        claim.workspaceId,
        claim.channelId,
        {
          telegramUserAccountId: sourceId,
          postLimit: claim.postLimit ?? undefined,
        },
        undefined,
        undefined,
        {
          ...guard,
          onChunkCommitted: (tx, progress) => {
            checkActive();
            return checkpointManualSyncProgress(tx, claim, progress);
          },
          onCommitted: (tx, progress) => {
            checkActive();
            return checkpointManualSyncTarget(tx, claim, {
              status: progress.imageUrlsFailed ? 'PARTIAL' : 'SUCCESS',
              result: {
                ...progress,
                reason: progress.imageUrlsFailed
                  ? 'Some post media could not be saved.'
                  : null,
              },
            });
          },
        },
      );
      return;
    }
    const historical = await this.moduleRef.resolve(
      TelegramChannelHistoricalSyncService,
      contextId,
      { strict: false },
    );
    const account = await access.verifiedSyncAccount(
      claim.workspaceId,
      channel,
      TelegramChannelDataType.CHANNEL_INFO,
      claim.requestedAccountId ?? undefined,
      undefined,
      {
        readOnly: true,
        allowedAccountIds,
        beforeLookup: async (id) => {
          await beforeRemote(id);
        },
        expectedTelegramUserId:
          claim.requestedAccountTelegramUserId ?? undefined,
      },
    );
    const result = await historical.syncPublicChannelInfo(
      claim.workspaceId,
      claim.channelId,
      account,
      {
        actorUserId: claim.actorUserId,
        allowedAccountIds,
        beforeRemote: async (id) => {
          await beforeRemote(id);
        },
        assertLive: async (tx, sourceIds) => {
          checkActive();
          await assertManualSyncLive(tx, claim);
          await this.assertSources(tx, claim, sourceIds);
        },
        onCommitted: (tx, result) => {
          checkActive();
          return checkpointManualSyncTarget(tx, claim, {
            status: result.pendingJoinRequestsVerified ? 'SUCCESS' : 'PARTIAL',
            result: {
              subscribersCount: result.subscribersCount,
              reason: result.pendingJoinRequestsVerified
                ? null
                : 'Pending request count not verified; previous count preserved.',
            },
          });
        },
      },
    );
    if (!result.updated) {
      if (result.reasonCode === 'IDENTITY_MISMATCH')
        throw new ManualSyncAccessRevoked();
      throw new Error('Channel observation superseded or source changed');
    }
  }

  private async executeStats(
    claim: ManualSyncClaim,
    stats: TelegramBroadcastStatsService,
    accountIds: string[],
    beforeRemote: (id: string) => Promise<void>,
    checkActive: () => void,
  ) {
    for (const [index, accountId] of accountIds.entries()) {
      checkActive();
      const hasNext = index + 1 < accountIds.length;
      let committed = false;
      const result = await stats.syncBroadcastStatsForWorkspace(
        claim.workspaceId,
        claim.channelId,
        accountId,
        {
          actorUserId: claim.actorUserId,
          deferDeniedSource: hasNext,
          beforeRemote: () => beforeRemote(accountId),
          assertLive: async (tx) => {
            checkActive();
            await assertManualSyncLive(tx, claim);
            await this.assertSources(tx, claim, [accountId]);
          },
          onCommitted: async (tx, result) => {
            checkActive();
            const normalized = result.snapshot?.normalizedStats;
            const graphs =
              normalized &&
              typeof normalized === 'object' &&
              !Array.isArray(normalized)
                ? normalized.graphs
                : null;
            const incomplete =
              graphs &&
              typeof graphs === 'object' &&
              !Array.isArray(graphs) &&
              Object.values(graphs).some(
                (graph) =>
                  graph &&
                  typeof graph === 'object' &&
                  !Array.isArray(graph) &&
                  (graph.status === 'pending' || graph.status === 'error'),
              );
            await checkpointManualSyncTarget(tx, claim, {
              status: result.available
                ? incomplete
                  ? 'PARTIAL'
                  : 'SUCCESS'
                : 'FAILED',
              result: {
                pointsUpserted: result.pointsUpserted,
                reason: result.available
                  ? incomplete
                    ? 'Some broadcast graph series were not available.'
                    : null
                  : 'Broadcast statistics were not available from this source.',
              },
            });
            committed = true;
          },
        },
        claim.expectedChatId,
      );
      if (committed) return;
      if (result.normalizedStatus === 'no_admin_rights' && hasNext) continue;
      if (result.normalizedStatus === 'identity_changed')
        throw new ManualSyncAccessRevoked();
      if (result.normalizedStatus === 'flood_wait') {
        // The canonical account preflight can observe a newly persisted wait
        // after our initial source selection. No RPC occurred in that branch.
        await beforeRemote(accountId);
        throw new ManualSyncReadDeferred(1000);
      }
      throw new Error('Broadcast statistics observation superseded');
    }
    throw new ManualSyncAccessRevoked();
  }

  private async assertSources(
    tx: Prisma.TransactionClient,
    claim: ManualSyncClaim,
    sourceIds: string[],
  ) {
    for (const id of [...new Set(sourceIds)].sort()) {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "TelegramChannelAdminLink" WHERE "workspaceId" = ${claim.workspaceId}
          AND "telegramChannelId" = ${claim.channelId}
          AND "telegramUserAccountIntegrationId" = ${id}
        FOR SHARE
      `;
      if (!rows.length) throw new ManualSyncAccessRevoked();
    }
  }

  private async recordFailure(claim: ManualSyncClaim, error: unknown) {
    const wait = getTelegramFloodWaitSeconds(error);
    const status =
      error instanceof HttpException ? error.getStatus() : undefined;
    const denied =
      error instanceof ManualSyncAccessRevoked ||
      status === 401 ||
      status === 403 ||
      status === 404;
    const cooled = error instanceof ManualSyncReadDeferred;
    const observedWait = error instanceof PublicInfoAccountRateLimit;
    const requestedDelay = Math.max(
      cooled || observedWait ? error.retryAfterMs : (wait ?? 0) * 1000,
      1_000 * 2 ** claim.attempts,
    );
    try {
      await this.prisma.$transaction(async (tx) => {
        let retryAfterMs = requestedDelay;
        if (observedWait) {
          const effective = await recordManualSyncAccountCooldown(
            tx,
            claim,
            error.accountId,
            error.telegramUserId,
            error.retryAfterMs,
          );
          retryAfterMs = Math.max(
            retryAfterMs,
            effective.getTime() - (await readTelegramImportClock(tx)).getTime(),
          );
        }
        const retry =
          cooled || (!denied && claim.attempts < MANUAL_SYNC_MAX_ATTEMPTS);
        await checkpointManualSyncTarget(
          tx,
          claim,
          retry
            ? {
                status: 'PENDING',
                retryAfterMs: Math.min(
                  MANUAL_SYNC_MAX_RETRY_MS,
                  Math.max(1000, retryAfterMs),
                ),
                refundAttempt: cooled,
              }
            : {
                status: 'FAILED',
                result: {
                  subscribersCount: null,
                  reason: denied
                    ? 'Channel or workspace access changed.'
                    : observedWait || wait !== null
                      ? 'Telegram rate limited this channel; retry later.'
                      : claim.section === 'BROADCAST_STATS'
                        ? 'Could not refresh broadcast statistics.'
                        : 'Could not refresh channel information.',
                },
              },
        );
      });
    } catch (checkpointError) {
      if (checkpointError instanceof ManualSyncAccessRevoked) {
        try {
          await this.prisma.$transaction((tx) =>
            checkpointManualSyncTarget(tx, claim, {
              status: 'FAILED',
              result: {
                subscribersCount: null,
                reason: 'Channel or workspace access changed.',
              },
            }),
          );
        } catch (finalError) {
          if (!(finalError instanceof ManualSyncClaimLost)) throw finalError;
        }
      } else if (!(checkpointError instanceof ManualSyncClaimLost))
        throw checkpointError;
      // A lost response after the atomic observation + checkpoint is safe.
    }
  }
}
