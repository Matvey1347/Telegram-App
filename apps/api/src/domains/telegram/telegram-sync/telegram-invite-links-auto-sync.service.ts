import { Injectable, Logger } from '@nestjs/common';
import { TelegramChannelDataType } from '@prisma/client';
import { sanitizeOperationalError } from '../../../common/security/operational-error';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramChannelAccessService } from '../telegram-channels/telegram-channel-access.service';
import { TelegramInviteSyncService } from '../telegram-channels/telegram-invite-sync.service';

/**
 * Brings every invite link of a channel into the link catalog as Telegram
 * reports it, including links created outside Nexeloq. It runs only the
 * invite-link section, so it stays light enough to repeat several times a day.
 */
@Injectable()
export class TelegramInviteLinksAutoSyncService {
  private readonly logger = new Logger(TelegramInviteLinksAutoSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TelegramChannelAccessService,
    private readonly inviteSync: TelegramInviteSyncService,
  ) {}

  async syncWorkspace(workspaceId: string) {
    const channels = await this.prisma.telegramChannel.findMany({
      where: {
        workspaceId,
        isActive: true,
        archivedAt: null,
        autoSyncEnabled: true,
        syncIncludeInviteLinks: true,
        adminLinks: {
          some: {
            telegramUserAccountIntegration: {
              isActive: true,
              status: 'connected',
            },
          },
        },
      },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        username: true,
        telegramChatId: true,
        inviteLink: true,
        telegramAccessHash: true,
        inviteLinksSyncFrom: true,
      },
    });
    let synced = 0;
    let partial = 0;
    let failed = 0;
    let imported = 0;
    for (const channel of channels) {
      try {
        const account = await this.access.verifiedSyncAccount(
          workspaceId,
          channel,
          TelegramChannelDataType.INVITE_LINKS,
        );
        const result = await this.inviteSync.syncChannelInviteLinks({
          workspaceId,
          channelId: channel.id,
          account,
          channelReference: this.access.mtprotoChannelReference(channel),
          createdFrom: channel.inviteLinksSyncFrom,
          lightweight: true,
        });
        synced += 1;
        imported += result.imported;
        if (result.scope !== 'ALL_ADMINS') partial += 1;
      } catch (error) {
        failed += 1;
        this.logger.warn(
          `Invite-link sync failed for channel=${channel.id}: ${sanitizeOperationalError(error, 'unknown error')}`,
        );
      }
    }
    return {
      summary: `Synced invite links for ${synced}/${channels.length} channels; ${imported} new links${
        partial ? `, ${partial} with partial visibility` : ''
      }${failed ? `, ${failed} failed` : ''}.`,
      details: { channels: channels.length, synced, partial, failed, imported },
    };
  }
}
