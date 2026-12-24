import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TelegramUserAccountStatus } from '@prisma/client';
import type { AdPlacementCheckResult } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramMtprotoClient } from '../../../telegram/shared/mtproto/telegram-mtproto.client';
import { placementLinkKey } from '../../../telegram/shared/mtproto/telegram-placement-link-reader';
import { TelegramChannelAccessService } from '../../telegram/telegram-channels/telegram-channel-access.service';
import { AdPlacementObservationService } from './ad-placement-observation.service';

const MAX_CHANNELS = 20;
const DAY_MS = 86_400_000;
const source = { select: { telegramUsername: true, url: true } } as const;

/** A public username, or the id of a channel the connected account is in. */
function channelReference(value: string | null | undefined) {
  const trimmed = (value ?? '').trim();
  if (/^-100\d+$/.test(trimmed)) return { telegramChatId: trimmed };
  const username = trimmed
    .replace(/^(https?:\/\/)?(www\.)?(t|telegram)\.me\/(s\/)?/i, '')
    .replace(/^@/, '')
    .replace(/\/+$/, '');
  return /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(username) ? { username } : null;
}

/**
 * Looks for the campaign links in recent posts of the partner channels (R109).
 * Runs only when a user asks: no timers, no idle calls, no publication lane.
 */
@Injectable()
export class AdPlacementCollectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mtproto: TelegramMtprotoClient,
    private readonly access: TelegramChannelAccessService,
    private readonly observations: AdPlacementObservationService,
  ) {}

  async check(
    workspaceId: string,
    adCampaignId: string,
    requested: string[] = [],
  ): Promise<AdPlacementCheckResult> {
    const campaign = await this.prisma.adCampaign.findFirst({
      where: { id: adCampaignId, workspaceId },
      select: {
        placementDate: true,
        createdAt: true,
        inviteLink: true,
        telegramInviteLinkId: true,
        inviteLinks: { select: { url: true } },
        botInviteLinks: { select: { inviteLink: { select: { url: true } } } },
        advertisingSource: source,
        advertisingChannels: { select: { advertisingSource: source } },
      },
    });
    if (!campaign) throw new NotFoundException('Campaign not found');
    const selected = campaign.telegramInviteLinkId
      ? await this.prisma.telegramInviteLink.findFirst({
          where: { id: campaign.telegramInviteLinkId, workspaceId },
          select: { url: true },
        })
      : null;

    const linkKeys = [
      campaign.inviteLink,
      selected?.url,
      ...campaign.inviteLinks.map((link) => link.url),
      ...campaign.botInviteLinks.map((link) => link.inviteLink.url),
    ].flatMap((url) => (url && placementLinkKey(url)) || []);
    if (!linkKeys.length)
      throw new BadRequestException('AD_PLACEMENT_LINK_MISSING');

    const references = [
      ...requested,
      ...[
        campaign.advertisingSource,
        ...campaign.advertisingChannels.map((row) => row.advertisingSource),
      ].map((row) =>
        channelReference(row?.telegramUsername)
          ? row?.telegramUsername
          : row?.url,
      ),
    ].flatMap((value) => channelReference(value) ?? []);
    const seen = new Set<string>();
    const unique = references.filter((ref) => {
      const key = JSON.stringify(ref).toLowerCase();
      return !seen.has(key) && Boolean(seen.add(key));
    });
    const channels = unique.slice(0, MAX_CHANNELS);
    if (!channels.length)
      throw new BadRequestException('AD_PLACEMENT_CHANNEL_MISSING');

    const account = await this.prisma.telegramUserAccountIntegration.findFirst({
      where: {
        workspaceId,
        isActive: true,
        status: TelegramUserAccountStatus.connected,
        sessionEncrypted: { not: null },
      },
      orderBy: [{ isPreferredInviteLinkAccount: 'desc' }, { createdAt: 'asc' }],
    });
    if (!account) throw new BadRequestException('AD_PLACEMENT_ACCOUNT_MISSING');

    const start = Math.min(
      campaign.createdAt.getTime(),
      campaign.placementDate?.getTime() ?? Infinity,
    );
    const results = await this.mtproto.findPlacementPosts({
      ...this.access.accountCredentials(account),
      channels,
      linkKeys: [...new Set(linkKeys)],
      since: new Date(start - DAY_MS),
    });

    for (const result of results) {
      if (!result.channelTgId) continue;
      const names = {
        observedChannelTitle: result.channelTitle ?? null,
        observedChannelUsername: result.channelUsername ?? null,
      };
      await this.observations.refreshChannel(
        workspaceId,
        result.channelTgId,
        names,
      );
      for (const match of result.matches) {
        await this.observations.record(workspaceId, {
          adCampaignId,
          source: 'SEARCH',
          observedChannelTgId: result.channelTgId,
          ...names,
          observedMessageId: match.messageId,
          messageDate: match.messageDate,
        });
      }
    }
    return {
      coverage: 'UNKNOWN',
      channels: unique.map((ref, index) => ({
        channel: ('username' in ref ? ref.username : ref.telegramChatId)!,
        status: results[index]?.status ?? 'SKIPPED',
        found: results[index]?.matches.length ?? 0,
      })),
    };
  }
}
