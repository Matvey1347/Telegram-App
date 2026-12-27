import { ConflictException, Injectable, Optional } from '@nestjs/common';
import { Prisma, TelegramUserAccountStatus } from '@prisma/client';
import type { TelegramAccountProfile } from '@api/telegram/shared/mtproto/telegram-mtproto-account-profile';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { WorkspaceService } from '../../../common/workspace.service';
import { OperationsNotificationPublisherService } from '../../operations/notifications/operations-notification-publisher.service';
import { OperationsNotificationStoreService } from '../../operations/notifications/operations-notification-store.service';

import { localStandCrmReading } from './telegram-user-account-local-stand';

type LoginAccountSnapshot = {
  id: string;
  workspaceId: string;
  label: string;
  updatedAt: Date;
  telegramUserId?: string | null;
};

export function telegramAccountCapabilityUpdate(
  profile: TelegramAccountProfile,
) {
  return {
    isPremium: profile.capabilities.isPremium,
    premiumCheckedAt: new Date(profile.capabilities.checkedAt),
    captionLengthMax: profile.capabilities.captionLengthMax,
    messageLengthMax: profile.capabilities.messageLengthMax,
    premiumCapabilities: {
      maxUploadFileSizeMb: profile.capabilities.maxUploadFileSizeMb,
      supportsCustomEmoji: profile.capabilities.supportsCustomEmoji,
      limitsSource: profile.capabilities.limitsSource,
    } as Prisma.InputJsonValue,
  };
}

@Injectable()
export class TelegramUserAccountLoginFinalizer {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryptionService: TokenEncryptionService,
    @Optional()
    private readonly notifications?: OperationsNotificationStoreService,
    @Optional()
    private readonly notificationPublisher?: OperationsNotificationPublisherService,
  ) {}

  /**
   * Telegram shows a scheduled queue only to the account that filled it. Under
   * another user this row would inherit posts it can neither see nor manage,
   * and they would look missing.
   */
  private async rejectReplacedScheduler(
    account: LoginAccountSnapshot,
    telegramUserId: string,
  ) {
    if (!account.telegramUserId || account.telegramUserId === telegramUserId)
      return;
    const outstanding = await this.prisma.telegramManagedPost.findFirst({
      where: {
        workspaceId: account.workspaceId,
        sourceType: 'MTPROTO',
        sourceId: account.id,
        status: 'SCHEDULED',
        telegramScheduledMessageIds: { isEmpty: false },
      },
      select: { id: true },
    });
    if (outstanding)
      throw new ConflictException(
        'This connection has posts scheduled in Telegram by another account. Sign in with that account, or add this one as a new connection.',
      );
  }

  async finalize(
    account: LoginAccountSnapshot,
    authorized: { session: string; profile: TelegramAccountProfile },
  ) {
    await this.rejectReplacedScheduler(account, authorized.profile.id);
    const encryptedSession = this.encryptionService.encrypt(authorized.session);
    const changed = await this.prisma.telegramUserAccountIntegration.updateMany(
      {
        where: {
          id: account.id,
          workspaceId: account.workspaceId,
          updatedAt: account.updatedAt,
        },
        data: {
          sessionEncrypted: encryptedSession.encrypted,
          sessionIv: encryptedSession.iv,
          sessionAuthTag: encryptedSession.authTag,
          inviteProbeToken: null,
          telegramUserId: authorized.profile.id,
          username: authorized.profile.username,
          firstName: authorized.profile.firstName,
          lastName: authorized.profile.lastName,
          photoUrl: authorized.profile.photoUrl ?? null,
          nameColor: authorized.profile.nameColor ?? null,
          label:
            (authorized.profile.username &&
              `@${String(authorized.profile.username).replace('@', '')}`) ||
            authorized.profile.firstName ||
            account.label,
          status: TelegramUserAccountStatus.connected,
          lastSyncedAt: new Date(),
          lastCheckedAt: new Date(),
          lastErrorMessage: null,
          loginPhoneCodeHash: null,
          loginTempSessionEncrypted: null,
          loginTempSessionIv: null,
          loginTempSessionAuthTag: null,
          loginStartedAt: null,
          ...telegramAccountCapabilityUpdate(authorized.profile),
          ...localStandCrmReading(authorized.profile.id),
        },
      },
    );
    if (changed.count !== 1) {
      throw new ConflictException(
        'A newer Telegram login attempt replaced this authorization.',
      );
    }
    notifyScheduledTaskDueWorkChanged(
      `workspace-auto-sync:${account.workspaceId}`,
    );
    if (this.notifications && this.notificationPublisher) {
      const recipientMemberIds = await this.prisma.$transaction((tx) =>
        this.notifications!.dismissBySourceKey(tx, {
          workspaceId: account.workspaceId,
          sourceKey: `telegram-account:${account.id}:reauth-required`,
        }),
      );
      this.notificationPublisher.invalidate(
        account.workspaceId,
        recipientMemberIds,
      );
    }
    return this.prisma.telegramUserAccountIntegration.findFirstOrThrow({
      where: { id: account.id, workspaceId: account.workspaceId },
      include: {
        assignedMember: WorkspaceService.assignedMemberInclude,
        createdByUser: WorkspaceService.createdByUserInclude,
      },
    });
  }
}
