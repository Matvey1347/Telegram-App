import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import {
  HttpException,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import { canonicalTelegramInviteLink } from '@api/telegram/shared/imports/telegram-import.helpers';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramChannelImportService } from './telegram-channel-import.service';
import { TelegramImportDueWorker } from './telegram-import-due-worker';
import {
  assertLivePrivateChannelImport,
  checkpointPrivateChannelImport,
  checkPrivateChannelImportClaim,
  claimPrivateChannelImport,
  nextPrivateChannelImportDue,
  PrivateChannelImportAccessRevoked,
  type PrivateChannelImportClaim,
  PrivateChannelImportClaimLost,
} from './telegram-private-channel-import-store';

import { TelegramChannelImportPreparationService } from './telegram-channel-import-preparation.service';
import { readInitialChannelImportState } from './telegram-initial-import-state';
import {
  beginPrivateInitialSync,
  finishPrivateInitialSync,
} from './telegram-private-channel-initial-sync-store';
import {
  runPrivateInitialSync,
  recordPrivateInitialFailure,
} from './telegram-private-channel-initial-sync';

function failureOutcome(claim: PrivateChannelImportClaim, failure: unknown) {
  const response =
    failure instanceof HttpException ? failure.getResponse() : null;
  const code =
    response && typeof response === 'object' && 'code' in response
      ? response.code
      : undefined;
  const status =
    failure instanceof HttpException ? failure.getStatus() : undefined;
  if (
    failure instanceof PrivateChannelImportAccessRevoked ||
    status === 401 ||
    status === 403
  )
    return { status: 'FAILED', errorCode: 'ACCESS_CHANGED' } as const;
  if (code === 'TELEGRAM_PRIVATE_CHANNEL_IMPORT_DUPLICATE_IDENTITY')
    return { status: 'FAILED', errorCode: 'DUPLICATE_IDENTITY' } as const;
  if (
    code === 'TELEGRAM_PRIVATE_INVITE_PENDING_APPROVAL' ||
    (code === 'TELEGRAM_PRIVATE_INVITE_MEMBERSHIP_UNCONFIRMED' &&
      claim.errorCode === 'PENDING_APPROVAL')
  )
    return {
      status: 'AWAITING_APPROVAL',
      errorCode: 'PENDING_APPROVAL',
    } as const;
  if (
    claim.checkOnly ||
    code === 'TELEGRAM_PRIVATE_INVITE_OUTCOME_UNKNOWN' ||
    code === 'TELEGRAM_PRIVATE_INVITE_JOIN_ALREADY_TRACKED' ||
    code === 'TELEGRAM_PRIVATE_INVITE_ACCOUNT_CHANGED' ||
    status === undefined ||
    status >= 500
  )
    return { status: 'CHECK_REQUIRED', errorCode: 'CHECK_MEMBERSHIP' } as const;
  return { status: 'FAILED', errorCode: 'IMPORT_REJECTED' } as const;
}

@Injectable()
export class TelegramPrivateChannelImportWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(TelegramPrivateChannelImportWorker.name);
  private stopped = false;
  private readonly dueWorker = new TelegramImportDueWorker(
    () => this.processNext(),
    () => nextPrivateChannelImportDue(this.prisma),
    () => this.logger.warn('Could not process queued private channel imports'),
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
    private readonly encryption: TokenEncryptionService,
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
    const operation = await claimPrivateChannelImport(this.prisma);
    if (!operation) return false;
    if ('expired' in operation) return true;
    if (operation.initialSync != null) {
      const state = readInitialChannelImportState(operation.initialSync);
      if (!state) {
        try {
          await this.prisma.$transaction((tx) =>
            finishPrivateInitialSync(tx, operation, 'FAILED'),
          );
        } catch (error) {
          if (!(error instanceof PrivateChannelImportClaimLost)) throw error;
        }
        return true;
      }
      try {
        const contextId = ContextIdFactory.create();
        this.moduleRef.registerRequestByContextId(
          {
            headers: { 'x-workspace-id': operation.workspaceId },
            user: { sub: operation.actorUserId },
          },
          contextId,
        );
        const prep = await this.moduleRef.resolve(
          TelegramChannelImportPreparationService,
          contextId,
          { strict: false },
        );
        await runPrivateInitialSync(this.prisma, prep, operation, state, () => {
          if (this.stopped) throw new PrivateChannelImportClaimLost();
        });
      } catch (error) {
        await recordPrivateInitialFailure(this.prisma, operation, state, error);
      }
      return true;
    }

    try {
      await checkPrivateChannelImportClaim(this.prisma, operation);
      const { inviteEncrypted, inviteIv, inviteAuthTag } = operation;
      if (!inviteEncrypted || !inviteIv || !inviteAuthTag) {
        await this.record(operation, {
          status: 'FAILED',
          errorCode: 'MISSING_INVITE',
        });
        return true;
      }
      const inviteHash = this.encryption.decrypt({
        encrypted: inviteEncrypted,
        iv: inviteIv,
        authTag: inviteAuthTag,
      });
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
      await importer.importPrivateChannel(
        operation.actorUserId,
        canonicalTelegramInviteLink(inviteHash),
        {
          checkOnly: operation.checkOnly,
          beforeLookup: () =>
            checkPrivateChannelImportClaim(this.prisma, operation),
          assertOwner: async (tx) => {
            await assertLivePrivateChannelImport(tx, operation, true);
          },
          onImported: async (tx, channelId, source) => {
            if (!operation.requestedInitialSync)
              return checkpointPrivateChannelImport(tx, operation, {
                status: 'SUCCESS',
                channelId,
              });
            const cutoffs = await tx.telegramChannel.findUniqueOrThrow({
              where: { id: channelId },
              select: { postsSyncFrom: true, inviteLinksSyncFrom: true },
            });
            return beginPrivateInitialSync(tx, operation, {
              stage: 'INVITES',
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
      if (!(error instanceof PrivateChannelImportClaimLost)) {
        await this.record(operation, failureOutcome(operation, error));
      }
    }
    return true;
  }

  private async record(
    operation: PrivateChannelImportClaim,
    outcome: Parameters<typeof checkpointPrivateChannelImport>[2],
  ) {
    try {
      await this.prisma.$transaction((tx) =>
        checkpointPrivateChannelImport(tx, operation, outcome),
      );
    } catch (error) {
      if (!(error instanceof PrivateChannelImportClaimLost)) throw error;
    }
  }
}
