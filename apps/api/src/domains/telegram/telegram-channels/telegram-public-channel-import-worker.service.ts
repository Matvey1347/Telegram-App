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
} from './telegram-public-channel-import-store';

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
          onImported: (tx, channelId) =>
            checkpointPublicChannelImport(tx, operation, {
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
    const wait = getTelegramFloodWaitSeconds(error);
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
      await this.prisma.$transaction((tx) =>
        checkpointPublicChannelImport(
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
            : {
                input: operation.input ?? '',
                status: 'FAILED',
                error: message,
              },
        ),
      );
    } catch (checkpointError) {
      // The import transaction may have committed even if its response was lost.
      if (!(checkpointError instanceof PublicChannelImportClaimLost))
        throw checkpointError;
    }
  }
}
