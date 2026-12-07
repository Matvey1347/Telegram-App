import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import type { Prisma } from '@prisma/client';
import { parseTelegramInviteReference } from '@api/telegram/shared/imports/telegram-import.helpers';
import { InviteCreationAccessLost, TelegramInviteLinkCreatorService } from '@api/telegram/shared/invites/telegram-invite-link-creator.service';
import type { TelegramInviteLinksResult } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { waitTelegramOperationWithTimeout } from '@api/telegram/shared/mtproto/telegram-publication-deadline';
import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramImportDueWorker } from './telegram-import-due-worker';
import {
  assertInviteAccess,
  beginInviteExport,
  claimInviteStage,
  InviteAccessChanged,
  InviteClaimLost,
  lockInviteClaim,
  nextInviteWake,
  recordInviteAck,
  type InviteClaim,
} from './telegram-invite-link-operation.store';
import { readTelegramImportClock } from './telegram-import-operation-time';

const EXPORT_WORK_TIMEOUT_MS = 40_000;

type InviteReceipt = {
  url: string;
  title: string;
  creatorTelegramUserId: string;
  creatorUsername: string | null;
  creatorFirstName: string | null;
  creatorLastName: string | null;
  createdAt: string | null;
  expiresAt: string | null;
  requestNeeded: boolean;
  usageLimit: number | null;
  joinedCount: number;
  requestedCount: number;
  isRevoked: boolean;
};

@Injectable()
export class TelegramInviteLinkOperationWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(TelegramInviteLinkOperationWorker.name);
  private readonly driver = new TelegramImportDueWorker(
    () => this.processNext(),
    () => nextInviteWake(this.prisma),
    () => this.logger.warn('Invite link operation worker could not finish due work'),
  );
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
    private readonly creator: TelegramInviteLinkCreatorService,
  ) {}

  onApplicationBootstrap() {
    if (!isLocalTelegramBotRuntime()) this.driver.start();
  }

  onApplicationShutdown() {
    this.stopped = true;
    this.driver.stop();
  }

  wake() {
    if (!isLocalTelegramBotRuntime()) this.driver.wake();
  }

  async processNext() {
    if (this.stopped || isLocalTelegramBotRuntime()) return false;
    const claim = await claimInviteStage(this.prisma);
    if (!claim) return false;
    if (claim.phase === 'PREPARING') await this.export(claim);
    if (claim.phase === 'ACKED') await this.project(claim);
    return true;
  }

  private async export(claim: InviteClaim) {
    const controller = new AbortController();
    try {
      await waitTelegramOperationWithTimeout(
        this.exportOnce(claim, controller.signal),
        EXPORT_WORK_TIMEOUT_MS,
        'Invite export work',
      );
    } catch (error) {
      controller.abort();
      if (!(error instanceof InviteClaimLost)) {
        await this.recordExportFailure(claim, error);
      }
    }
  }

  private async exportOnce(claim: InviteClaim, signal: AbortSignal) {
    const channel = await this.prisma.telegramChannel.findFirst({
      where: {
        id: claim.channelId, workspaceId: claim.workspaceId, telegramChatId: claim.telegramChatId,
        isActive: true, archivedAt: null,
      },
      select: { username: true, telegramChatId: true, telegramAccessHash: true },
    });
    if (!channel) throw new InviteAccessChanged();
    const context = ContextIdFactory.create();
    this.moduleRef.registerRequestByContextId({
      headers: { 'x-workspace-id': claim.workspaceId },
      user: { sub: claim.actorUserId },
    }, context);
    const access = await this.moduleRef.resolve(TelegramChannelAccessService, context, { strict: false });
    const account = await access.connectedAccount(claim.workspaceId, claim.channelId, claim.accountId);
    if (account.telegramUserId !== claim.telegramUserId) throw new InviteAccessChanged();
    signal.throwIfAborted();
    if (this.stopped) throw new InviteClaimLost();
    await this.creator.create({
      ...access.accountCredentials(account),
      channel,
      title: claim.title,
      requestNeeded: claim.requestNeeded,
      expiresAt: claim.expiresAt ?? undefined,
      usageLimit: claim.usageLimit ?? undefined,
      monthlyFeeStars: claim.monthlyFeeStars ?? undefined,
      durable: {
        telegramChatId: claim.telegramChatId,
        telegramUserId: claim.telegramUserId,
        signal,
        beforeExport: async () => {
          signal.throwIfAborted();
          if (this.stopped) throw new InviteClaimLost();
          await this.prisma.$transaction((tx) => beginInviteExport(tx, claim));
          if (this.stopped) throw new InviteClaimLost();
        },
        onExported: (link) => this.recordAcknowledgement(claim, link),
      },
    });
  }

  private async recordAcknowledgement(claim: InviteClaim, link: TelegramInviteLinksResult['links'][number]) {
    if (!parseTelegramInviteReference(link.url) || link.telegramCreatorUserId !== claim.telegramUserId) {
      throw new Error('Telegram invite acknowledgement could not be tied to the accepted export');
    }
    const receipt: InviteReceipt = {
      url: link.url,
      title: link.title || claim.title,
      creatorTelegramUserId: link.telegramCreatorUserId,
      creatorUsername: link.creatorUsername,
      creatorFirstName: link.creatorFirstName,
      creatorLastName: link.creatorLastName,
      createdAt: link.createdAt?.toISOString() ?? null,
      expiresAt: link.expireDate?.toISOString() ?? null,
      requestNeeded: link.requestNeeded,
      usageLimit: link.usageLimit,
      joinedCount: link.usage,
      requestedCount: link.requested,
      isRevoked: link.revoked,
    };
    try {
      // Retrying the identical owner-bound ACK only retries PostgreSQL. It
      // cannot invoke Telegram again, even if the previous commit succeeded.
      for (let attempt = 0; ; attempt += 1) {
        try {
          await recordInviteAck(this.prisma, claim, receipt);
          return;
        } catch (error) {
          if (attempt === 2) throw error;
        }
      }
    } finally {
      this.wake();
    }
  }

  private async recordExportFailure(claim: InviteClaim, error: unknown) {
    const now = await readTelegramImportClock(this.prisma);
    const definiteFailure = error instanceof InviteCreationAccessLost || error instanceof InviteAccessChanged;
    const retriable = !definiteFailure && claim.attempts < 3;
    // Once STARTED exists, its own due-time recovery records UNKNOWN. Leave
    // the same owner available for a late positive ACK.
    await this.prisma.telegramInviteLinkStage.updateMany({
      where: { id: claim.id, phase: 'PREPARING', owner: claim.owner },
      data: retriable
        ? { phase: 'PENDING', owner: null, dueAt: new Date(now.getTime() + 2_000 * claim.attempts), updatedAt: now }
        : { phase: 'FAILED', owner: null, dueAt: null, updatedAt: now,
            errorCode: definiteFailure ? 'INVITE_ACCESS_CHANGED' : 'PREPARATION_EXHAUSTED' },
    });
  }

  private async project(claim: InviteClaim) {
    const receipt = claim.receipt as InviteReceipt;
    try {
      await this.prisma.$transaction(async (tx) => {
        await lockInviteClaim(tx, claim, 'ACKED');
        await assertInviteAccess(tx, claim, false);
        const account = await tx.telegramUserAccountIntegration.findFirst({
          where: { id: claim.accountId, workspaceId: claim.workspaceId, telegramUserId: claim.telegramUserId },
          select: { assignedMemberId: true },
        });
        const now = await lockInviteClaim(tx, claim, 'ACKED');
        const resultId = await this.persistLink(tx, claim, receipt, now, account?.assignedMemberId ?? null);
        await tx.telegramInviteLinkStage.update({
          where: { id: claim.id },
          data: { phase: 'SUCCESS', resultId, dueAt: null, owner: null, updatedAt: now },
        });
      });
    } catch (error) {
      if (!(error instanceof InviteClaimLost) && !(error instanceof InviteAccessChanged)) throw error;
      if (error instanceof InviteAccessChanged) {
        const now = await readTelegramImportClock(this.prisma);
        await this.prisma.telegramInviteLinkStage.updateMany({
          where: { id: claim.id, phase: 'ACKED', owner: claim.owner },
          data: { phase: 'UNKNOWN', dueAt: null, owner: null, updatedAt: now, errorCode: 'ACK_PROJECTION_REQUIRED' },
        });
      }
    }
  }

  private async persistLink(
    tx: Prisma.TransactionClient,
    claim: InviteClaim,
    receipt: InviteReceipt,
    now: Date,
    creatorMemberId: string | null,
  ) {
    const scope = { workspaceId: claim.workspaceId, telegramChannelId: claim.channelId, url: receipt.url };
    const link = await tx.telegramInviteLink.upsert({
      where: { workspaceId_telegramChannelId_url: scope },
      // Existing synchronization may already have seen this link with newer counters.
      update: {},
      create: {
        ...scope,
        name: receipt.title,
        telegramInviteLinkId: receipt.url,
        creatorTelegramUserId: receipt.creatorTelegramUserId,
        creatorUsername: receipt.creatorUsername,
        creatorFirstName: receipt.creatorFirstName,
        creatorLastName: receipt.creatorLastName,
        createdBy: [receipt.creatorFirstName, receipt.creatorLastName].filter(Boolean).join(' ') || receipt.creatorUsername,
        creatorMemberId,
        creatorMatchSource: creatorMemberId ? 'TELEGRAM_USER_ID' : 'UNRESOLVED',
        telegramCreatedAt: receipt.createdAt ? new Date(receipt.createdAt) : null,
        expireDate: receipt.expiresAt ? new Date(receipt.expiresAt) : null,
        createsJoinRequest: receipt.requestNeeded,
        memberLimit: receipt.usageLimit,
        joinedCount: receipt.joinedCount,
        requestedCount: receipt.requestedCount,
        peakAttributedCount: receipt.joinedCount + receipt.requestedCount,
        joinedObserved: true,
        requestedObserved: true,
        joinedObservedAt: now,
        requestedObservedAt: now,
        lastSyncedAt: now,
        isRevoked: receipt.isRevoked,
      },
      select: { id: true },
    });
    return link.id;
  }
}
