import { removePlacementAccess } from '@api/telegram/shared/imports/telegram-placement-channels';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { TelegramSourceType } from '@prisma/client';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { safeTelegramUserAccount } from './telegram-user-account-login-state';
import { TelegramAccountRuntimeNotifier } from '../../../common/telegram-account-runtime-notifier.service';

@Injectable()
export class TelegramUserAccountRemovalService {
  private readonly logger = new Logger(TelegramUserAccountRemovalService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
    private readonly runtimeNotifier: TelegramAccountRuntimeNotifier = new TelegramAccountRuntimeNotifier(),
  ) {}

  async remove(userId: string, accountId: string) {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const existing = await this.prisma.telegramUserAccountIntegration.findFirst(
      { where: { id: accountId, workspaceId }, select: { id: true } },
    );
    if (!existing)
      throw new NotFoundException('Telegram user account not found');
    const [conversation, defaultSettings] = await Promise.all([
      this.prisma.telegramCrmConversation.findFirst({
        where: { workspaceId, mtprotoAccountId: accountId },
        select: { id: true },
      }),
      this.prisma.telegramAdCrmWorkspaceSettings.findFirst({
        where: { workspaceId, defaultCrmSenderAccountId: accountId },
        select: { workspaceId: true },
      }),
    ]);
    if (conversation || defaultSettings) {
      throw new ConflictException(
        'Telegram account is used by CRM Conversations or as the default CRM sender',
      );
    }
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.telegramChannelAdminLink.deleteMany({
        where: { workspaceId, telegramUserAccountIntegrationId: accountId },
      });
      await tx.telegramChannelSourceAccess.deleteMany({
        where: {
          workspaceId,
          sourceId: accountId,
          sourceType: TelegramSourceType.MTPROTO,
        },
      });
      await tx.telegramChannelDataSource.deleteMany({
        where: {
          workspaceId,
          sourceId: accountId,
          sourceType: TelegramSourceType.MTPROTO,
        },
      });
      // Preserve permitted discovery evidence while removing the account binding.
      await tx.telegramLeadSource.updateMany({
        where: { workspaceId, accountId },
        data: {
          accountId: null,
          monitoringState: 'ACCESS_LOST',
          coverageState: 'GAPPED',
          coverageFrom: null,
          lastErrorCode: 'ACCOUNT_REMOVED',
        },
      });
      return tx.telegramUserAccountIntegration.delete({
        where: { id: accountId },
      });
    });
    // Left rows give nobody any rights: the account is gone, and the next read of
    // any account or bot in the workspace removes them.
    await removePlacementAccess(this.prisma, {
      workspaceId,
      sourceId: accountId,
      sourceType: TelegramSourceType.MTPROTO,
    }).catch(() =>
      this.logger.warn(
        'Placement rights of a removed account were not cleaned',
      ),
    );
    this.runtimeNotifier.wake({
      workspaceId,
      accountId,
      reason: 'removed',
    });
    notifyScheduledTaskDueWorkChanged(`workspace-auto-sync:${workspaceId}`);
    return safeTelegramUserAccount(row);
  }
}
