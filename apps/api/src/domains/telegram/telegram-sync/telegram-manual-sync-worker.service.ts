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
import { TelegramChannelAccessService } from '../telegram-channels/telegram-channel-access.service';
import { TelegramChannelHistoricalSyncService } from '../telegram-channels/telegram-channel-historical-sync.service';
import { PublicInfoAccountRateLimit } from '../telegram-channels/telegram-public-info-observation';
import { TelegramImportDueWorker } from '../telegram-channels/telegram-import-due-worker';
import {
  assertManualSyncLive,
  checkpointManualSyncTarget,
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
    this.due.start();
  }
  onApplicationShutdown() {
    this.stopped = true;
    this.due.stop();
  }
  wake() {
    this.due.wake();
  }

  async processNext() {
    if (this.stopped) return false;
    const claim = await claimManualSyncTarget(this.prisma);
    if (!claim) return false;
    let timer: NodeJS.Timeout | undefined;
    try {
      if (claim.attempts > MANUAL_SYNC_MAX_ATTEMPTS)
        throw new Error('Manual sync attempts exhausted');
      await Promise.race([
        this.execute(claim),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () =>
              reject(new Error('Manual sync observation deadline exceeded')),
            EXECUTION_LIMIT_MS,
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

  private async execute(claim: ManualSyncClaim) {
    // The network read is outside the transaction. Its eventual response can
    // commit only through the exact live claim in the observation transaction.
    const beforeRemote = async (sourceId?: string) =>
      this.prisma.$transaction(async (tx) => {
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
            select: { manualSyncRetryAfter: true },
          });
          if (!source) throw new ManualSyncAccessRevoked();
          if (source.manualSyncRetryAfter && source.manualSyncRetryAfter > now)
            throw new ManualSyncReadDeferred(
              source.manualSyncRetryAfter.getTime() - now.getTime(),
            );
        }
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
              select: { telegramUserId: true, manualSyncRetryAfter: true },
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
        !source.manualSyncRetryAfter || source.manualSyncRetryAfter <= now,
    );
    if (!eligible.length) {
      const earliest = Math.min(
        ...applicable.map(({ telegramUserAccountIntegration: source }) =>
          source.manualSyncRetryAfter!.getTime(),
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
    const [access, historical] = await Promise.all([
      this.moduleRef.resolve(TelegramChannelAccessService, contextId, {
        strict: false,
      }),
      this.moduleRef.resolve(TelegramChannelHistoricalSyncService, contextId, {
        strict: false,
      }),
    ]);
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
        allowedAccountIds,
        beforeRemote: async (id) => {
          await beforeRemote(id);
        },
        assertLive: async (tx, sourceIds) => {
          await assertManualSyncLive(tx, claim);
          await this.assertSources(tx, claim, sourceIds);
        },
        onCommitted: (tx, result) =>
          checkpointManualSyncTarget(tx, claim, {
            status: result.pendingJoinRequestsVerified ? 'SUCCESS' : 'PARTIAL',
            result: {
              subscribersCount: result.subscribersCount,
              reason: result.pendingJoinRequestsVerified
                ? null
                : 'Pending request count not verified; previous count preserved.',
            },
          }),
      },
    );
    if (!result.updated) {
      if (result.reasonCode === 'IDENTITY_MISMATCH')
        throw new ManualSyncAccessRevoked();
      throw new Error('Channel observation superseded or source changed');
    }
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
            effective.getTime() - Date.now(),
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
