import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import {
  HttpException,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import type { Prisma } from '@prisma/client';
import { getTelegramFloodWaitSeconds } from '@api/telegram/shared/mtproto/telegram-session-errors';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  DuplicateChannelImportIdentity,
  TelegramChannelImportService,
} from './telegram-channel-import.service';
import { TelegramImportDueWorker } from './telegram-import-due-worker';
import { PublicChannelImportCooldown } from './telegram-public-channel-import-account';
import { PublicInfoAccountRateLimit } from './telegram-public-info-observation';
import { readTelegramImportClock } from './telegram-import-operation-time';
import {
  assertLivePublicChannelImport,
  checkpointPublicChannelImport,
  checkPublicChannelImportLookup,
  claimPublicChannelImport,
  nextPublicChannelImportDue,
  PUBLIC_CHANNEL_IMPORT_ATTEMPTS,
  PublicChannelImportAccessRevoked,
  type PublicChannelImportClaim,
  PublicChannelImportClaimLost,
  readPublicImportInitialSync,
  advancePublicInitialSync,
  checkpointPublicInitialMetricsProgress,
  assertPublicInitialSyncSource,
  lockPublicChannelImportScope,
  INITIAL_IMPORT_SYNC_STAGES,
} from './telegram-public-channel-import-store';
import { TelegramChannelImportPreparationService } from './telegram-channel-import-preparation.service';

@Injectable()
export class TelegramPublicChannelImportWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(TelegramPublicChannelImportWorker.name);
  private stopped = false;
  private readonly dueWorker = new TelegramImportDueWorker(
    () => this.processNext(),
    () => nextPublicChannelImportDue(this.prisma),
    () => this.logger.warn('Could not process queued public channel imports'),
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {}

  onApplicationBootstrap() {
    if (!isLocalTelegramBotRuntime()) this.dueWorker.start();
  }

  onApplicationShutdown() {
    this.stopped = true;
    this.dueWorker.stop();
  }

  wake() {
    if (!isLocalTelegramBotRuntime()) this.dueWorker.wake();
  }

  async processNext(): Promise<boolean> {
    if (this.stopped || isLocalTelegramBotRuntime()) return false;
    const operation = await claimPublicChannelImport(this.prisma);
    if (!operation) return false;
    if (
      !operation.input ||
      (operation.initialSync &&
        !readPublicImportInitialSync(operation.initialSync)) ||
      operation.attempts > PUBLIC_CHANNEL_IMPORT_ATTEMPTS
    ) {
      await this.recordFailure(
        operation,
        new Error('Public channel retry limit reached'),
        true,
      );
      return true;
    }

    try {
      const beforeLookup = async (tx?: Prisma.TransactionClient) => {
        if (tx) await assertLivePublicChannelImport(tx, operation, true);
        else await checkPublicChannelImportLookup(this.prisma, operation);
      };
      await beforeLookup();
      const contextId = ContextIdFactory.create();
      this.moduleRef.registerRequestByContextId(
        {
          headers: { 'x-workspace-id': operation.workspaceId },
          user: { sub: operation.actorUserId },
        },
        contextId,
      );
      const initialSync = readPublicImportInitialSync(operation.initialSync);
      if (initialSync && initialSync.stage !== 'IMPORT') {
        await assertPublicInitialSyncSource(
          this.prisma,
          operation,
          initialSync,
        );
        const prep = await this.moduleRef.resolve(
          TelegramChannelImportPreparationService,
          contextId,
          { strict: false },
        );
        await beforeLookup();
        let stageCommitted = false;
        const metricsController = new AbortController();
        const stagePromise = prep.runInitialImportBackfillStage(
          initialSync.stage,
          {
            userId: operation.actorUserId,
            workspaceId: operation.workspaceId,
            channelId: initialSync.channelId,
            accountId: initialSync.accountId,
          },
          initialSync.stage === 'BROADCAST_STATS'
            ? {
                actorUserId: operation.actorUserId,
                beforeRemote: async () => {
                  await beforeLookup();
                  await assertPublicInitialSyncSource(
                    this.prisma,
                    operation,
                    initialSync,
                  );
                },
                assertLive: async (tx) => {
                  await lockPublicChannelImportScope(tx, operation);
                  await assertLivePublicChannelImport(tx, operation, true);
                  await assertPublicInitialSyncSource(
                    tx,
                    operation,
                    initialSync,
                  );
                },
                onCommitted: async (tx, observation) => {
                  await checkpointPublicChannelImport(tx, operation, {
                    input: initialSync.input,
                    channelId: initialSync.channelId,
                    status: 'IMPORTED',
                    initialSync:
                      observation.available && !initialSync.metricsPartial
                        ? 'SUCCESS'
                        : 'FAILED',
                  });
                  stageCommitted = true;
                },
              }
            : undefined,
          initialSync.telegramChatId,
          initialSync.stage === 'METRICS'
            ? {
                signal: metricsController.signal,
                expectedChatId: initialSync.telegramChatId,
                beforeRemote: async (id) => {
                  metricsController.signal.throwIfAborted();
                  if (id !== initialSync.accountId)
                    throw new PublicChannelImportAccessRevoked();
                  await beforeLookup();
                  await assertPublicInitialSyncSource(
                    this.prisma,
                    operation,
                    initialSync,
                  );
                  const [account] = await this.prisma.$queryRaw<
                    Array<{ retryAt: Date | null; now: Date }>
                  >`SELECT GREATEST("manualSyncRetryAfter", "publicChannelImportRetryAfter") AS "retryAt", clock_timestamp() AT TIME ZONE 'UTC' AS now FROM "TelegramUserAccountIntegration" WHERE id=${id} AND "workspaceId"=${operation.workspaceId}`;
                  if (account?.retryAt && account.retryAt > account.now)
                    throw new PublicChannelImportCooldown(
                      account.retryAt,
                      false,
                    );
                },
                assertLive: async (tx, id) => {
                  metricsController.signal.throwIfAborted();
                  if (id !== initialSync.accountId)
                    throw new PublicChannelImportAccessRevoked();
                  await lockPublicChannelImportScope(tx, operation);
                  await assertLivePublicChannelImport(tx, operation, true);
                  await assertPublicInitialSyncSource(
                    tx,
                    operation,
                    initialSync,
                  );
                },
                onChunkCommitted: (tx, progress) =>
                  checkpointPublicInitialMetricsProgress(
                    tx,
                    operation,
                    initialSync,
                    progress.processedPosts,
                  ),
                onCommitted: async (tx, progress) => {
                  await advancePublicInitialSync(tx, operation, {
                    ...initialSync,
                    stage: 'OLDER_METRICS',
                    metricsProcessed: progress.processedPosts,
                    ...(progress.imageUrlsFailed > 0 && {
                      metricsPartial: true,
                    }),
                  });
                  stageCommitted = true;
                },
              }
            : undefined,
        );
        let timer: NodeJS.Timeout | undefined;
        const result =
          initialSync.stage === 'METRICS'
            ? await Promise.race([
                stagePromise,
                new Promise<never>((_, reject) => {
                  timer = setTimeout(() => {
                    metricsController.abort();
                    reject(new Error('Initial post metrics deadline reached'));
                  }, 90_000);
                  timer.unref?.();
                }),
              ]).finally(() => {
                if (timer) clearTimeout(timer);
              })
            : await stagePromise;
        if (stageCommitted) return true;
        if (result && 'success' in result && result.success === false)
          throw new Error('Initial synchronization stage was unsuccessful');
        const nextStage =
          INITIAL_IMPORT_SYNC_STAGES[
            INITIAL_IMPORT_SYNC_STAGES.indexOf(initialSync.stage) + 1
          ];
        await this.prisma.$transaction(async (tx) => {
          await assertPublicInitialSyncSource(tx, operation, initialSync);
          if (nextStage) {
            await advancePublicInitialSync(tx, operation, {
              ...initialSync,
              stage: nextStage,
            });
          } else {
            await checkpointPublicChannelImport(tx, operation, {
              input: initialSync.input,
              channelId: initialSync.channelId,
              status: 'IMPORTED',
              initialSync: initialSync.metricsPartial ? 'FAILED' : 'SUCCESS',
            });
          }
        });
        return true;
      }
      const importer = await this.moduleRef.resolve(
        TelegramChannelImportService,
        contextId,
        { strict: false },
      );
      await importer.importPublicChannel(
        operation.actorUserId,
        operation.input,
        {
          beforeLookup,
          onImported: (tx, channelId, source) =>
            initialSync?.stage === 'IMPORT'
              ? advancePublicInitialSync(tx, operation, {
                  stage: 'HISTORY',
                  input: operation.input,
                  channelId,
                  accountId: source.id,
                  telegramUserId: source.telegramUserId,
                  telegramChatId: source.telegramChatId,
                })
              : checkpointPublicChannelImport(tx, operation, {
                  input: operation.input,
                  status: 'IMPORTED',
                  channelId,
                }),
        },
      );
    } catch (error) {
      if (!(error instanceof PublicChannelImportClaimLost))
        await this.recordFailure(operation, error);
    }
    return true;
  }

  private async recordFailure(
    operation: PublicChannelImportClaim,
    error: unknown,
    exhausted = false,
  ) {
    const status =
      error instanceof HttpException ? error.getStatus() : undefined;
    const denied =
      error instanceof PublicChannelImportAccessRevoked ||
      status === 401 ||
      status === 403;
    const metricWait =
      error instanceof PublicInfoAccountRateLimit ? error : null;
    const wait = metricWait
      ? Math.ceil(metricWait.retryAfterMs / 1000)
      : getTelegramFloodWaitSeconds(error);
    const cooldown =
      error instanceof PublicChannelImportCooldown ? error : null;
    const confirmedFailure =
      denied ||
      (status !== undefined &&
        status < 500 &&
        status !== 409 &&
        status !== 429);
    const retry =
      !confirmedFailure &&
      !exhausted &&
      (cooldown?.attempted === false ||
        operation.attempts < PUBLIC_CHANNEL_IMPORT_ATTEMPTS);
    const message = denied
      ? 'Workspace access changed.'
      : error instanceof DuplicateChannelImportIdentity
        ? error.message
        : cooldown || wait !== null
          ? 'Telegram rate limited this channel. Try again later.'
          : confirmedFailure
            ? 'Could not verify the public channel or its administrator access.'
            : 'Could not import the channel after retrying.';
    try {
      const initialSync = readPublicImportInitialSync(operation.initialSync);
      await this.prisma.$transaction(async (tx) => {
        if (
          metricWait &&
          initialSync &&
          initialSync.stage === 'METRICS' &&
          metricWait.accountId === initialSync.accountId &&
          metricWait.telegramUserId === initialSync.telegramUserId
        ) {
          await lockPublicChannelImportScope(tx, operation);
          await assertLivePublicChannelImport(tx, operation, true);
          await assertPublicInitialSyncSource(tx, operation, initialSync);
          const now = await readTelegramImportClock(tx);
          const deadline = new Date(+now + metricWait.retryAfterMs);
          await tx.$executeRaw`UPDATE "TelegramUserAccountIntegration" SET "manualSyncRetryAfter"=GREATEST("manualSyncRetryAfter", ${deadline}) WHERE id=${metricWait.accountId} AND "workspaceId"=${operation.workspaceId} AND "telegramUserId"=${metricWait.telegramUserId}`;
        }
        await checkpointPublicChannelImport(
          tx,
          operation,
          retry
            ? {
                retryAfterMs: Math.max(
                  (wait ?? 0) * 1_000,
                  1_000 * 2 ** (operation.attempts - 1),
                ),
                ...(cooldown && {
                  retryAt: cooldown.retryAt,
                  refundAttempt: !cooldown.attempted,
                }),
              }
            : initialSync && initialSync.stage !== 'IMPORT'
              ? {
                  input: initialSync.input,
                  status: 'IMPORTED',
                  channelId: initialSync.channelId,
                  initialSync: 'FAILED',
                }
              : {
                  input: operation.input ?? '',
                  status: 'FAILED',
                  error: message,
                },
        );
      });
    } catch (checkpointError) {
      // The import transaction may have committed even if its response was lost.
      if (!(checkpointError instanceof PublicChannelImportClaimLost))
        throw checkpointError;
    }
  }
}
