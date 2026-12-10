import { Injectable, Logger } from '@nestjs/common';
import { TelegramChannelDataType } from '@prisma/client';
import { normalizeTelegramInviteLink } from '@telegram-system/shared/telegram-invite-link';
import { sanitizeOperationalError } from '../../../common/security/operational-error';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramChannelAccessService } from '../telegram-channels/telegram-channel-access.service';
import { TelegramInviteAttributionService } from '../telegram-channels/telegram-invite-attribution.service';
import { TelegramInviteSyncService } from '../telegram-channels/telegram-invite-sync.service';

/** Channels the frequent invite-link discovery covers. */
export const inviteLinkAutoSyncChannelWhere = (workspaceId: string) => ({
  workspaceId,
  isActive: true,
  archivedAt: null,
  autoSyncEnabled: true,
  syncIncludeInviteLinks: true,
  adminLinks: {
    some: {
      telegramUserAccountIntegration: {
        isActive: true,
        status: 'connected' as const,
      },
    },
  },
});

/**
 * Adds invite links created outside Nexeloq to the link catalog as Telegram
 * reports them. It only inserts links the catalog does not have yet: counters,
 * revocation and history of known links stay with the daily full sync and the
 * campaign/VP flows, so this frequent run writes nothing when nothing is new.
 * The account is chosen from stored access records, without a live access
 * check whose deadline could cancel a shared publishing transport.
 */
@Injectable()
export class TelegramInviteLinksAutoSyncService {
  private readonly logger = new Logger(TelegramInviteLinksAutoSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TelegramChannelAccessService,
    private readonly mtprotoClient: TelegramMtprotoClient,
    private readonly attribution: TelegramInviteAttributionService,
    private readonly inviteSync: TelegramInviteSyncService,
  ) {}

  async syncWorkspace(workspaceId: string) {
    const channels = await this.prisma.telegramChannel.findMany({
      where: inviteLinkAutoSyncChannelWhere(workspaceId),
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
    let maps:
      | ReturnType<
          TelegramInviteAttributionService['buildInviteAttributionMaps']
        >
      | undefined;
    let synced = 0;
    let failed = 0;
    let imported = 0;
    for (const channel of channels) {
      try {
        const account = await this.access.connectedAccount(
          workspaceId,
          channel.id,
          await this.access.bestMtprotoAccountId(
            workspaceId,
            channel.id,
            TelegramChannelDataType.INVITE_LINKS,
          ),
        );
        const remote = await this.mtprotoClient.getAllChannelInviteLinks({
          ...this.access.accountCredentials(account),
          channel: this.access.mtprotoChannelReference(channel),
          createdFrom: channel.inviteLinksSyncFrom,
        });
        const newLinks = await this.linksMissingFromCatalog(
          workspaceId,
          channel.id,
          remote.links,
        );
        for (const link of newLinks) {
          await this.inviteSync.persistInviteLinkFromRemote({
            workspaceId,
            channelId: channel.id,
            link,
            maps: await (maps ??=
              this.attribution.buildInviteAttributionMaps(workspaceId)),
            processedCount: 1,
            totalLinks: 1,
            warnings: [],
            progressStep: { current: 1, total: 1 },
          });
          imported += 1;
        }
        synced += 1;
      } catch (error) {
        failed += 1;
        this.logger.warn(
          `Invite-link discovery failed for channel=${channel.id}: ${sanitizeOperationalError(error, 'unknown error')}`,
        );
      }
    }
    // Isolated channel failures keep the run going, but a run in which no
    // channel could be read must surface as a failed task.
    if (channels.length && !synced) {
      throw new Error(
        `Invite-link discovery failed for all ${channels.length} channels.`,
      );
    }
    return {
      summary: `Checked invite links of ${synced}/${channels.length} channels; ${imported} new links${
        failed ? `, ${failed} failed` : ''
      }.`,
      details: { channels: channels.length, synced, failed, imported },
    };
  }

  /** One bounded lookup per channel; legacy joinchat rows match `+hash`. */
  private async linksMissingFromCatalog<T extends { url: string }>(
    workspaceId: string,
    channelId: string,
    links: T[],
  ) {
    if (!links.length) return [];
    const key = (url: string) => normalizeTelegramInviteLink(url) ?? url;
    const variants = links.flatMap(({ url }) => {
      const canonical = key(url);
      return [
        url,
        canonical,
        canonical.replace('https://t.me/+', 'https://t.me/joinchat/'),
      ];
    });
    const known = await this.prisma.telegramInviteLink.findMany({
      where: {
        workspaceId,
        telegramChannelId: channelId,
        url: { in: [...new Set(variants)] },
      },
      select: { url: true },
    });
    const knownKeys = new Set(known.map(({ url }) => key(url)));
    return links.filter(({ url }) => !knownKeys.has(key(url)));
  }
}
