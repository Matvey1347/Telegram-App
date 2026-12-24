import { Injectable, Logger } from '@nestjs/common';
import { ResponseCacheService } from '../../../common/response-cache.service';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { syncTelegramUserAccountDialogs } from '../telegram-user-accounts/telegram-user-account-dialog-sync';
import { InviteLinkDiscoveryBudget } from './invite-link-discovery-budget';

const accountsPerPass = 2;

/** Recover before the full-sync query requires a connected admin link. */
@Injectable()
export class TelegramChannelRoleRecovery {
  private readonly passes = new ResponseCacheService();
  private readonly logger = new Logger(TelegramChannelRoleRecovery.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryptionService: TokenEncryptionService,
    private readonly mtprotoClient: TelegramMtprotoClient,
    private readonly sourceAccessService: TelegramSourceAccessService,
    private readonly budget: InviteLinkDiscoveryBudget,
  ) {}

  async recover(workspaceId: string, signal?: AbortSignal) {
    if (signal?.aborted) return;
    const { budget } = this;
    await this.passes.getOrSet(
      workspaceId,
      budget.limits.passWindowMs,
      async () => {
        try {
          const channels = {
            workspaceId,
            isActive: true,
            archivedAt: null,
            autoSyncEnabled: true,
            telegramChatId: { not: null },
            adminLinks: {
              none: {
                telegramUserAccountIntegration: {
                  isActive: true,
                  status: 'connected' as const,
                },
              },
            },
          };
          const count = await this.prisma.telegramChannel.count({
            where: channels,
          });
          if (!count) return;
          const accounts = {
            workspaceId,
            isActive: true,
            status: 'connected' as const,
            mtprotoPublishingEnabled: false,
            sessionEncrypted: { not: null },
            sessionIv: { not: null },
            sessionAuthTag: { not: null },
          };
          const readers =
            await this.prisma.telegramUserAccountIntegration.count({
              where: accounts,
            });
          if (!readers) return;

          // Rotate through every account page per channel page, even across restarts.
          const day = Math.floor(Date.now() / 86_400_000);
          const pages = Math.ceil(readers / accountsPerPass);
          const take = budget.limits.maxChannelsPerRun;
          const batch = await this.prisma.telegramChannel.findMany({
            where: channels,
            select: { id: true },
            orderBy: { id: 'asc' },
            take,
            skip: (Math.floor(day / pages) % Math.ceil(count / take)) * take,
          });
          if (!batch.length) return;
          const candidates =
            await this.prisma.telegramUserAccountIntegration.findMany({
              where: accounts,
              select: { id: true },
              orderBy: { id: 'asc' },
              take: accountsPerPass,
              skip: (day % pages) * accountsPerPass,
            });
          for (const { id } of candidates) {
            if (signal?.aborted) return;
            if (budget.deferred(id)) continue;
            await budget.pace();
            if (signal?.aborted || budget.deferred(id)) continue;
            try {
              const result = await syncTelegramUserAccountDialogs(
                {
                  prisma: this.prisma,
                  encryptionService: this.encryptionService,
                  mtprotoClient: this.mtprotoClient,
                  sourceAccessService: this.sourceAccessService,
                  recoveryOnly: true,
                },
                workspaceId,
                id,
                undefined,
                batch.map((row) => row.id),
              );
              if (result.matchedChannels)
                notifyScheduledTaskDueWorkChanged(
                  `workspace-auto-sync:${workspaceId}`,
                );
            } catch (error) {
              budget.recordFloodWait(id, error);
              this.logger.warn(
                'Skipped unavailable account during channel role recovery',
              );
            }
          }
        } catch {
          this.logger.warn(
            'Role recovery unavailable, continuing scheduled channel sync',
          );
        }
      },
    );
  }
}
