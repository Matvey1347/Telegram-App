import { Injectable, Logger } from '@nestjs/common';
import {
  TelegramChannelDataType,
  TelegramSourceType,
  TelegramUserAccountStatus,
} from '@prisma/client';
import { normalizeTelegramInviteLink } from '@telegram-system/shared/telegram-invite-link';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { sanitizeOperationalError } from '../../../common/security/operational-error';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramChannelAccessService } from '../telegram-channels/telegram-channel-access.service';
import { TelegramInviteAttributionService } from '../telegram-channels/telegram-invite-attribution.service';
import { remoteInviteLinkPayload } from '../telegram-channels/telegram-invite-remote-payload';

/**
 * Channels the frequent invite-link discovery covers: the same stored criteria
 * the run uses to pick an account (an MTProto source with invite-link rights
 * whose account is connected with a session), so arming and execution agree.
 */
export async function inviteLinkAutoSyncChannelWhere(
  prisma: Pick<PrismaService, 'telegramUserAccountIntegration'>,
  workspaceId: string,
) {
  const accounts = await prisma.telegramUserAccountIntegration.findMany({
    where: {
      workspaceId,
      isActive: true,
      status: TelegramUserAccountStatus.connected,
      sessionEncrypted: { not: null },
      sessionIv: { not: null },
      sessionAuthTag: { not: null },
    },
    select: { id: true },
  });
  return {
    workspaceId,
    isActive: true,
    archivedAt: null,
    autoSyncEnabled: true,
    syncIncludeInviteLinks: true,
    sourceAccesses: {
      some: {
        sourceType: TelegramSourceType.MTPROTO,
        canManageInviteLinks: true,
        sourceId: { in: accounts.map(({ id }) => id) },
      },
    },
  };
}

/**
 * Adds invite links created outside Nexeloq to the link catalog as Telegram
 * reports them. It only inserts links the catalog does not have yet, with an
 * insert that leaves a concurrently created row untouched: counters,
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
  ) {}

  async syncWorkspace(workspaceId: string) {
    const channels = await this.prisma.telegramChannel.findMany({
      where: await inviteLinkAutoSyncChannelWhere(this.prisma, workspaceId),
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
    // Armed state can lag an archive or lost access; an empty selection asks
    // the scheduler to re-evaluate eligibility, which disarms the task.
    if (!channels.length) {
      notifyScheduledTaskDueWorkChanged(`workspace-auto-sync:${workspaceId}`);
    }
    let maps:
      | ReturnType<
          TelegramInviteAttributionService['buildInviteAttributionMaps']
        >
      | undefined;
    const counts = { complete: 0, partial: 0, failed: 0, imported: 0 };
    for (const channel of channels) {
      try {
        const accountId = await this.access.bestMtprotoAccountId(
          workspaceId,
          channel.id,
          TelegramChannelDataType.INVITE_LINKS,
        );
        // Never fall back to a posting account the invite selector rejected.
        if (!accountId) throw new Error('No invite-capable account.');
        const account = await this.access.connectedAccount(
          workspaceId,
          channel.id,
          accountId,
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
        if (newLinks.length) {
          const resolvedMaps = await (maps ??=
            this.attribution.buildInviteAttributionMaps(workspaceId));
          const observedAt = new Date();
          const { count } = await this.prisma.telegramInviteLink.createMany({
            data: newLinks.map((link) => {
              const { payload } = remoteInviteLinkPayload({
                link,
                maps: resolvedMaps,
                existing: null,
                observedAt,
              });
              // With no existing row an unobserved counter is left unset.
              return {
                workspaceId,
                telegramChannelId: channel.id,
                url: link.url,
                ...payload,
                joinedCount: payload.joinedCount ?? undefined,
                requestedCount: payload.requestedCount ?? undefined,
              };
            }),
            skipDuplicates: true,
          });
          counts.imported += count;
        }
        if (remote.scope === 'ALL_ADMINS') {
          counts.complete += 1;
        } else {
          // Links found are kept, but the channel's coverage was incomplete.
          counts.partial += 1;
          this.logger.warn(
            `Invite-link discovery read only part of channel=${channel.id}: ${remote.warnings.length} warnings`,
          );
        }
      } catch (error) {
        counts.failed += 1;
        this.logger.warn(
          `Invite-link discovery failed for channel=${channel.id}: ${sanitizeOperationalError(error, 'unknown error')}`,
        );
      }
    }
    const { complete, partial, failed, imported } = counts;
    const summary = `Checked invite links of ${complete}/${channels.length} channels; ${imported} new links${
      partial ? `, ${partial} partial` : ''
    }${failed ? `, ${failed} failed` : ''}.`;
    // Isolated channel problems keep the run going, but a run in which no
    // channel could be read completely must surface as a failed task.
    if (channels.length && !complete) {
      throw new Error(`Invite-link discovery incomplete. ${summary}`);
    }
    return { summary, details: { channels: channels.length, ...counts } };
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
