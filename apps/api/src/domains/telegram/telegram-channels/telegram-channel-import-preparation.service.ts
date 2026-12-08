import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { type Prisma, TelegramUserAccountStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  type ResolvedTelegramEntity,
  type TelegramImportInput,
} from '@api/telegram/shared/imports/telegram-import.helpers';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { PrivateInvitePreDispatchSessionRevoked } from '@api/telegram/shared/mtproto/telegram-mtproto-exact-invite';
import { TelegramBroadcastStatsService } from './telegram-broadcast-stats.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramChannelCatalogService } from './telegram-channel-catalog.service';
import {
  TelegramChannelHistoricalSyncService,
  type HistoricalPostsExecution,
} from './telegram-channel-historical-sync.service';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import {
  type BulkProgressCallback,
  type PrivateChannelImportHooks,
} from './telegram-channels.internal';
import { TelegramPostMetricsService } from './telegram-post-metrics.service';
import type { InviteSyncExecution } from './telegram-invite-sync.service';
import type { PostMetricsSyncExecution } from './telegram-channel-read-observation';
import {
  initialImportBackfillStages,
  type InitialImportBackfillParams,
  type InitialImportStatsExecution,
} from './telegram-initial-import-backfill';
import type { InitialImportSyncStage } from './telegram-public-channel-import-store';
import {
  isRevokedTelegramSessionError,
  REVOKED_TELEGRAM_SESSION_MESSAGE,
} from '@api/telegram/shared/mtproto/telegram-session-errors';
import {
  type PrivateChannelJoinClaim,
  TelegramPrivateChannelJoinJournalService,
} from './telegram-private-channel-join-journal.service';

const CHANNEL_IDENTITY_CANDIDATE_LIMIT = 100;
type ImportScope = { workspaceId: string; actorUserId: string };
type ImportAccount = Awaited<
  ReturnType<TelegramChannelImportPreparationService['connectedAccounts']>
>[number];

@Injectable()
export class TelegramChannelImportPreparationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mtprotoClient: TelegramMtprotoClient,
    private readonly telegramChannelsSupportService: TelegramChannelsSupportService,
    private readonly telegramChannelAccessService: TelegramChannelAccessService,
    private readonly telegramChannelCatalogService: TelegramChannelCatalogService,
    private readonly telegramChannelHistoricalSyncService: TelegramChannelHistoricalSyncService,
    private readonly telegramPostMetricsService: TelegramPostMetricsService,
    private readonly telegramBroadcastStatsService: TelegramBroadcastStatsService,
    private readonly privateJoinJournal: TelegramPrivateChannelJoinJournalService,
  ) {}

  private readonly logger = new Logger('TelegramChannelsService');

  public importProgressSteps(inputType: TelegramImportInput['type']) {
    if (inputType === 'invite') {
      return [
        'Parsing import input',
        'Checking private invite',
        'Resolving Telegram channel',
        'Adding channel to workspace',
        'Importing channel history and metrics',
      ] as const;
    }
    return [
      'Parsing import input',
      'Resolving Telegram channel',
      'Adding channel to workspace',
      'Importing channel history and metrics',
    ] as const;
  }

  public async notifyImportProgress(
    onProgress: BulkProgressCallback | undefined,
    steps: readonly string[],
    index: number,
  ) {
    await this.telegramChannelsSupportService.notifyTaskProgress(
      onProgress,
      index + 1,
      steps.length,
      steps[index],
    );
  }

  public ensureImportableChannelEntity(
    info: ResolvedTelegramEntity,
    inputType: TelegramImportInput['type'],
  ) {
    if (info.kind === 'channel' && !String(info.telegramChatId || '').trim()) {
      if (inputType === 'invite') {
        throw new BadRequestException(
          'Private invite links cannot be imported without joining the channel. Join it manually in Telegram first, then import it again.',
        );
      }
      throw new BadRequestException(
        'Could not resolve a real Telegram channel for import.',
      );
    }
    return info;
  }

  public async resolveImportEntity(
    account: {
      id: string;
      apiId: string;
      apiHashEncrypted: string;
      apiHashIv: string;
      apiHashAuthTag: string;
      sessionEncrypted: string | null;
      sessionIv: string | null;
      sessionAuthTag: string | null;
    },
    input: TelegramImportInput,
    respectFloodWait = false,
  ) {
    const credentials =
      this.telegramChannelAccessService.accountCredentials(account);
    if (input.type === 'title') {
      return this.mtprotoClient.findAccessibleChannelInfoByTitle({
        ...credentials,
        titleQuery: input.titleQuery,
      });
    }
    if (input.type === 'invite') {
      throw new BadRequestException(
        'Private invites require a journaled import.',
      );
    }
    return this.mtprotoClient.getPublicChannelInfo({
      ...credentials,
      channelRef: input.channelRef,
      ...(respectFloodWait && { respectFloodWait }),
    });
  }

  public async resolvePrivateImportEntity(
    scope: ImportScope,
    accounts: ImportAccount[],
    input: Extract<TelegramImportInput, { type: 'invite' }>,
    hooks?: PrivateChannelImportHooks,
  ) {
    const binding = await this.privateJoinJournal.findScopedBinding({
      ...scope,
      inviteHash: input.inviteHash,
    });
    const candidates = binding
      ? accounts
          .filter(
            ({ telegramUserId }) => telegramUserId === binding.telegramUserId,
          )
          .sort(
            (left, right) =>
              Number(right.id === binding.accountId) -
              Number(left.id === binding.accountId),
          )
      : accounts;
    for (const account of candidates) {
      if (!account.telegramUserId) continue;
      await hooks?.beforeLookup();
      try {
        const info = await this.importPrivateWithAccount(
          scope,
          account,
          account.telegramUserId,
          input.inviteHash,
          hooks,
        );
        return {
          account,
          info: this.ensureImportableChannelEntity(info, input.type),
        };
      } catch (error) {
        if (!(error instanceof PrivateInvitePreDispatchSessionRevoked))
          throw error;
        await this.privateJoinJournal.markPreDispatchRevoked({
          ...scope,
          account,
          verifiedTelegramUserId: account.telegramUserId,
        });
      }
    }
    throw new ConflictException(
      'Reconnect the Telegram account used for this private invite.',
    );
  }

  private importPrivateWithAccount(
    scope: ImportScope,
    account: ImportAccount,
    expectedTelegramUserId: string,
    inviteHash: string,
    hooks?: PrivateChannelImportHooks,
  ) {
    const credentials =
      this.telegramChannelAccessService.accountCredentials(account);
    let claim: PrivateChannelJoinClaim | null = null;
    return this.mtprotoClient.importPrivateChannelInvite(
      {
        ...credentials,
        expectedTelegramUserId,
        inviteHash,
        readOnly: hooks?.checkOnly,
      },
      {
        start: async (verifiedTelegramUserId) => {
          claim = await this.privateJoinJournal.claimStart(
            { ...scope, account, verifiedTelegramUserId, inviteHash },
            hooks?.assertOwner,
          );
          if (!claim) {
            throw new ConflictException({
              code: 'TELEGRAM_PRIVATE_INVITE_JOIN_ALREADY_TRACKED',
              message:
                'Telegram has not confirmed membership yet. Check the same invite again after joining or receiving approval.',
            });
          }
        },
        observeMembership: async (verifiedTelegramUserId, telegramChatId) => {
          await this.privateJoinJournal.confirmMembership({
            ...scope,
            account,
            verifiedTelegramUserId,
            inviteHash,
            telegramChatId,
          });
        },
        recordUnconfirmed: async (phase) => {
          if (claim)
            await this.privateJoinJournal.settleStarted(claim, { phase });
        },
      },
    );
  }

  public assertPrivateImportConnection(
    tx: Prisma.TransactionClient,
    scope: ImportScope,
    account: ImportAccount,
  ) {
    if (!account.telegramUserId)
      throw new ConflictException(
        'Could not verify the connected Telegram account.',
      );
    return this.privateJoinJournal.assertCurrentConnection(tx, {
      ...scope,
      account,
      verifiedTelegramUserId: account.telegramUserId,
    });
  }

  private initialBackfillStages(
    params: InitialImportBackfillParams,
    statsExecution?: InitialImportStatsExecution,
    expectedChatId?: string,
    metricsExecution?: PostMetricsSyncExecution,
    historyExecution?: HistoricalPostsExecution,
    inviteExecution?: InviteSyncExecution,
  ) {
    return initialImportBackfillStages(
      this.telegramChannelHistoricalSyncService,
      this.telegramPostMetricsService,
      this.telegramBroadcastStatsService,
      params,
      statsExecution,
      expectedChatId,
      metricsExecution,
      historyExecution,
      inviteExecution,
    );
  }

  public runInitialImportBackfillStage(
    stage: InitialImportSyncStage,
    params: InitialImportBackfillParams,
    statsExecution?: InitialImportStatsExecution,
    expectedChatId?: string,
    metricsExecution?: PostMetricsSyncExecution,
    historyExecution?: HistoricalPostsExecution,
    inviteExecution?: InviteSyncExecution,
  ) {
    return this.initialBackfillStages(
      params,
      statsExecution,
      expectedChatId,
      metricsExecution,
      historyExecution,
      inviteExecution,
    )[stage]();
  }

  public async runInitialImportBackfill(params: InitialImportBackfillParams) {
    try {
      const cutoffs =
        await this.telegramChannelCatalogService.getChannelSyncCutoffs(
          params.workspaceId,
          params.channelId,
        );
      const stages = this.initialBackfillStages(params);
      const historical = await stages.HISTORY();
      const postsMetricsSync = await stages.METRICS();
      const olderPostsBackfill = await stages.OLDER_METRICS();
      const channelStatsSync = await stages.BROADCAST_STATS();
      return {
        success: true,
        ...this.telegramChannelCatalogService.syncCutoffMetadata(cutoffs),
        historical,
        postsMetricsSync,
        olderPostsBackfill,
        channelStatsSync,
      };
    } catch (error) {
      this.logger.warn(
        `Initial Telegram import backfill skipped for channel=${params.channelId}: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return {
        success: false,
        error: error instanceof Error ? error.message : 'unknown error',
      };
    }
  }

  public async connectedAccounts(workspaceId: string, userId: string) {
    const accounts = await this.prisma.telegramUserAccountIntegration.findMany({
      where: {
        workspaceId,
        isActive: true,
        status: TelegramUserAccountStatus.connected,
      },
      select: {
        id: true,
        workspaceId: true,
        label: true,
        username: true,
        firstName: true,
        phoneMasked: true,
        telegramUserId: true,
        apiId: true,
        apiHashEncrypted: true,
        apiHashIv: true,
        apiHashAuthTag: true,
        sessionEncrypted: true,
        sessionIv: true,
        sessionAuthTag: true,
        publicChannelImportRetryAfter: true,
        assignedMember: { select: { userId: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    if (!accounts.length) {
      throw new BadRequestException(
        'Connect an active Telegram user account before importing public channels',
      );
    }
    return accounts.sort((left, right) => {
      const leftPriority = left.assignedMember?.userId === userId ? 0 : 1;
      const rightPriority = right.assignedMember?.userId === userId ? 0 : 1;
      return leftPriority - rightPriority;
    });
  }

  public async markInvalidSession(accountId: string, error: unknown) {
    if (!isRevokedTelegramSessionError(error)) return false;
    await this.prisma.telegramUserAccountIntegration.update({
      where: { id: accountId },
      data: {
        status: TelegramUserAccountStatus.error,
        lastCheckedAt: new Date(),
        lastErrorMessage: REVOKED_TELEGRAM_SESSION_MESSAGE,
      },
    });
    return true;
  }

  public async findMatchingChannels(
    workspaceId: string,
    username: string | null,
    telegramChatId: string,
    db: Pick<Prisma.TransactionClient, 'telegramChannel'> = this.prisma,
    duplicatePolicy: 'merge' | 'reject' = 'merge',
  ) {
    const normalizedChatId = normalizeTelegramChannelId(telegramChatId);
    if (!normalizedChatId) return [];
    const aliases = [
      normalizedChatId,
      `-${normalizedChatId}`,
      `-100${normalizedChatId}`,
    ].filter((alias) => normalizeTelegramChannelId(alias) === normalizedChatId);
    const select = {
      id: true,
      telegramChatId: true,
      createdAt: true,
      acquisitionType: true,
      postsSyncFrom: true,
      inviteLinksSyncFrom: true,
      purchaseTransactionId: true,
      adminLinks: { where: { workspaceId }, select: { id: true }, take: 1 },
    } as const satisfies Prisma.TelegramChannelSelect;
    const exact = await db.telegramChannel.findMany({
      where: {
        workspaceId,
        telegramChatId: { in: aliases },
      },
      select,
      take:
        duplicatePolicy === 'reject' ? 2 : CHANNEL_IDENTITY_CANDIDATE_LIMIT + 1,
    });
    if (exact.length > CHANNEL_IDENTITY_CANDIDATE_LIMIT)
      throw new ConflictException(
        'Too many workspace channels share this Telegram identity',
      );
    if (exact.length || !username) return exact;

    // Usernames can move between Telegram channels. A single unbound legacy
    // row is eligible for adoption, but a username cannot prove ownership.
    const unbound = await db.telegramChannel.findMany({
      where: {
        workspaceId,
        username,
        OR: [{ telegramChatId: null }, { telegramChatId: '' }],
      },
      select,
      take: 2,
    });
    return unbound.length === 1 ? unbound : [];
  }

  public pickCanonicalChannel<
    T extends { id: string; adminLinks?: unknown[]; createdAt: Date },
  >(channels: readonly T[]) {
    return [...channels].sort((left, right) => {
      const leftAdmin = (left.adminLinks?.length || 0) > 0 ? 0 : 1;
      const rightAdmin = (right.adminLinks?.length || 0) > 0 ? 0 : 1;
      if (leftAdmin !== rightAdmin) return leftAdmin - rightAdmin;
      return (
        left.createdAt.getTime() - right.createdAt.getTime() ||
        left.id.localeCompare(right.id)
      );
    })[0];
  }

  public async mergeDuplicateChannels(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    canonicalId: string,
    duplicateIds: string[],
  ) {
    if (!duplicateIds.length) return;
    const adminLinks = await tx.telegramChannelAdminLink.findMany({
      where: { workspaceId, telegramChannelId: { in: duplicateIds } },
      select: { telegramUserAccountIntegrationId: true, source: true },
    });
    if (adminLinks.length) {
      await tx.telegramChannelAdminLink.createMany({
        data: adminLinks.map((link) => ({
          workspaceId,
          telegramChannelId: canonicalId,
          telegramUserAccountIntegrationId:
            link.telegramUserAccountIntegrationId,
          source: link.source || 'mtproto',
        })),
        skipDuplicates: true,
      });
    }

    const placements = await tx.adCampaignTelegramChannelPlacement.findMany({
      where: { telegramChannelId: { in: duplicateIds } },
      select: { adCampaignId: true },
    });
    if (placements.length) {
      await tx.adCampaignTelegramChannelPlacement.createMany({
        data: placements.map((placement) => ({
          adCampaignId: placement.adCampaignId,
          telegramChannelId: canonicalId,
        })),
        skipDuplicates: true,
      });
    }

    await tx.telegramChannelAdminLink.deleteMany({
      where: { workspaceId, telegramChannelId: { in: duplicateIds } },
    });
    await tx.adCampaignTelegramChannelPlacement.deleteMany({
      where: { telegramChannelId: { in: duplicateIds } },
    });
    await tx.adCampaign.updateMany({
      where: { workspaceId, telegramChannelId: { in: duplicateIds } },
      data: { telegramChannelId: canonicalId },
    });
    await tx.telegramInviteLink.updateMany({
      where: { workspaceId, telegramChannelId: { in: duplicateIds } },
      data: { telegramChannelId: canonicalId },
    });
    await tx.promo.updateMany({
      where: { workspaceId, telegramChannelId: { in: duplicateIds } },
      data: { telegramChannelId: canonicalId },
    });
    await tx.telegramChannel.updateMany({
      where: { workspaceId, id: { in: duplicateIds } },
      data: { isActive: false },
    });
  }
}
