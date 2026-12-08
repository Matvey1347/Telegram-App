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
  checkpointPublicInitialSyncProgress,
  assertPublicInitialSyncSource,
  lockPublicChannelImportScope,
  currentInitialImportStage,
  nextInitialImportStage,
  hasPartialInitialSync,
} from './telegram-public-channel-import-store';
import { runInitialImportStage } from './telegram-initial-import-stage-runner';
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
        const stage = currentInitialImportStage(initialSync);
        const checkActive = () => {
          if (this.stopped) throw new PublicChannelImportClaimLost();
        };
        const beforeRemote = async (id: string) => {
          checkActive();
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
            throw new PublicChannelImportCooldown(account.retryAt, false);
          checkActive();
        };
        const assertLive = async (tx: Prisma.TransactionClient, id: string) => {
          checkActive();
          if (id !== initialSync.accountId)
            throw new PublicChannelImportAccessRevoked();
          await lockPublicChannelImportScope(tx, operation);
          await assertLivePublicChannelImport(tx, operation, true);
          await assertPublicInitialSyncSource(tx, operation, initialSync, true);
          checkActive();
        };
        await runInitialImportStage({
          prisma: this.prisma,
          prep,
          state: initialSync,
          workspaceId: operation.workspaceId,
          actorUserId: operation.actorUserId,
          checkActive,
          beforeRemote,
          assertLive,
          progress: (tx, patch) =>
            checkpointPublicInitialSyncProgress(
              tx,
              operation,
              initialSync,
              patch,
            ),
          advance: async (tx, patch) => {
            const nextStage = nextInitialImportStage(stage);
            if (!nextStage) throw new PublicChannelImportClaimLost();
            await advancePublicInitialSync(tx, operation, {
              ...initialSync,
              ...patch,
              stage: nextStage,
            });
          },
          finish: (tx, available) =>
            checkpointPublicChannelImport(tx, operation, {
              input: initialSync.input,
              channelId: initialSync.channelId,
              status: 'IMPORTED',
              initialSync:
                available && !hasPartialInitialSync(initialSync)
                  ? 'SUCCESS'
                  : 'FAILED',
            }),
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
          onImported: async (tx, channelId, source) => {
            if (initialSync?.stage !== 'IMPORT')
              return checkpointPublicChannelImport(tx, operation, {
                input: operation.input,
                status: 'IMPORTED',
                channelId,
              });
            const cutoffs = await tx.telegramChannel.findUniqueOrThrow({
              where: { id: channelId },
              select: { postsSyncFrom: true, inviteLinksSyncFrom: true },
            });
            return advancePublicInitialSync(tx, operation, {
              stage: 'INVITES',
              input: operation.input,
              channelId,
              accountId: source.id,
              telegramUserId: source.telegramUserId,
              telegramChatId: source.telegramChatId,
              postsFrom: cutoffs.postsSyncFrom?.toISOString() ?? null,
              inviteLinksCreatedFrom:
                cutoffs.inviteLinksSyncFrom?.toISOString() ?? null,
            });
          },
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
    const accountWait =
      error instanceof PublicInfoAccountRateLimit ? error : null;
    const wait = accountWait
      ? Math.ceil(accountWait.retryAfterMs / 1000)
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
    const initialSync = readPublicImportInitialSync(operation.initialSync);
    try {
      await this.prisma.$transaction(async (tx) => {
        if (
          accountWait &&
          initialSync &&
          initialSync.stage !== 'IMPORT' &&
          accountWait.accountId === initialSync.accountId &&
          accountWait.telegramUserId === initialSync.telegramUserId
        ) {
          await lockPublicChannelImportScope(tx, operation);
          await assertLivePublicChannelImport(tx, operation, true);
          await assertPublicInitialSyncSource(tx, operation, initialSync);
          const now = await readTelegramImportClock(tx);
          const deadline = new Date(+now + accountWait.retryAfterMs);
          await tx.$executeRaw`UPDATE "TelegramUserAccountIntegration" SET "manualSyncRetryAfter"=GREATEST("manualSyncRetryAfter", ${deadline}::timestamp) WHERE id=${accountWait.accountId} AND "workspaceId"=${operation.workspaceId} AND "telegramUserId"=${accountWait.telegramUserId}`;
        }
        if (
          !retry &&
          !denied &&
          initialSync &&
          initialSync.stage !== 'IMPORT'
        ) {
          const stage = currentInitialImportStage(initialSync);
          const next = nextInitialImportStage(stage);
          if (next) {
            await lockPublicChannelImportScope(tx, operation);
            await assertLivePublicChannelImport(tx, operation, true);
            await assertPublicInitialSyncSource(
              tx,
              operation,
              initialSync,
              true,
            );
            await advancePublicInitialSync(tx, operation, {
              ...initialSync,
              stage: next,
              failedStages: [
                ...new Set([...(initialSync.failedStages ?? []), stage]),
              ],
              ...(stage === 'INVITES' && {
                invitesCompleted: true,
                invitesPartial: true,
              }),
            });
            return;
          }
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
      if (checkpointError instanceof PublicChannelImportClaimLost) return;
      if (
        checkpointError instanceof PublicChannelImportAccessRevoked &&
        initialSync &&
        initialSync.stage !== 'IMPORT'
      ) {
        try {
          await this.prisma.$transaction((tx) =>
            checkpointPublicChannelImport(tx, operation, {
              input: initialSync.input,
              status: 'IMPORTED',
              channelId: initialSync.channelId,
              initialSync: 'FAILED',
            }),
          );
        } catch (finalError) {
          if (!(finalError instanceof PublicChannelImportClaimLost))
            throw finalError;
        }
        return;
      }
      throw checkpointError;
    }
  }
}
