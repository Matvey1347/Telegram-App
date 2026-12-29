import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TelegramUserAccountStatus } from '@prisma/client';
import type {
  AdPlacementCheckResult,
  CrossPromotionPlacementPost,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramMtprotoClient } from '../../../telegram/shared/mtproto/telegram-mtproto.client';
import { placementLinkKey } from '../../../telegram/shared/mtproto/telegram-placement-link-reader';
import { TelegramChannelAccessService } from '../../telegram/telegram-channels/telegram-channel-access.service';
import {
  AdPlacementObservationService,
  type AdPlacementSubject,
} from './ad-placement-observation.service';

const MAX_CHANNELS = 20;
const DAY_MS = 86_400_000;
const source = { select: { telegramUsername: true, url: true } } as const;

/** How an unattended search differs from the button. */
export type AdPlacementSearchOptions = {
  /** Read through an account that does not publish when there is one. */
  preferNonPublishing?: boolean;
  onFlood?: () => void;
};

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

/** Partner-side channels; `partnerChannelIds` is filled only on old plans. */
function partnerChannelIds(plan: {
  partnerChannelIds: string[];
  publicationPost: unknown;
}) {
  const post = (plan.publicationPost ?? {}) as CrossPromotionPlacementPost;
  const placements = [
    ...(post.partnerPlacements ?? []),
    ...(post.partnerPublications ?? []).flatMap((item) => item.placements),
  ];
  return [
    ...new Set([
      ...plan.partnerChannelIds,
      ...placements.map((placement) => placement.telegramChannelId),
    ]),
  ];
}

/**
 * Looks for the campaign links in recent posts of the partner channels (R109).
 * Runs when a user asks or from the daily analytics run: no timers of its own,
 * no publication lane.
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
    options: AdPlacementSearchOptions = {},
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

    const start = Math.min(
      campaign.createdAt.getTime(),
      campaign.placementDate?.getTime() ?? Infinity,
    );
    return this.scan(
      workspaceId,
      { adCampaignId },
      {
        urls: [
          campaign.inviteLink,
          selected?.url,
          ...campaign.inviteLinks.map((link) => link.url),
          ...campaign.botInviteLinks.map((link) => link.inviteLink.url),
        ],
        channels: [
          ...requested,
          ...[
            campaign.advertisingSource,
            ...campaign.advertisingChannels.map((row) => row.advertisingSource),
          ].map((row) =>
            channelReference(row?.telegramUsername)
              ? row?.telegramUsername
              : row?.url,
          ),
        ],
        since: new Date(start - DAY_MS),
      },
      options,
    );
  }

  /** The partner posts our invite links in an exchange: look for them there. */
  async checkPlan(
    workspaceId: string,
    crossPromotionPlanId: string,
    requested: string[] = [],
    options: AdPlacementSearchOptions = {},
  ): Promise<AdPlacementCheckResult> {
    const plan = await this.prisma.crossPromotionPlan.findFirst({
      where: {
        id: crossPromotionPlanId,
        workspaceId,
        kind: 'DIRECT_MUTUAL',
      },
      select: {
        scheduledAt: true,
        createdAt: true,
        targets: true,
        partnerTelegramUsername: true,
        partnerChannelIds: true,
        publicationPost: true,
        advertiser: { select: { telegramUsername: true } },
      },
    });
    if (!plan) throw new NotFoundException('Exchange plan not found');
    const linkIds = (plan.targets as Array<{ inviteLinkId?: string }>).flatMap(
      (target) => target.inviteLinkId ?? [],
    );
    const [links, partnerChannels] = await Promise.all([
      this.prisma.telegramInviteLink.findMany({
        where: { workspaceId, id: { in: linkIds } },
        select: { url: true },
      }),
      this.prisma.telegramChannel.findMany({
        where: { workspaceId, id: { in: partnerChannelIds(plan) } },
        select: { username: true, telegramChatId: true },
      }),
    ]);
    const start = Math.min(
      plan.createdAt.getTime(),
      plan.scheduledAt.getTime(),
    );
    return this.scan(
      workspaceId,
      { crossPromotionPlanId },
      {
        urls: links.map((link) => link.url),
        channels: [
          ...requested,
          plan.partnerTelegramUsername,
          plan.advertiser?.telegramUsername,
          ...partnerChannels.map(
            (channel) =>
              channel.username ??
              channel.telegramChatId?.replace(/^(?=\d)/, '-100'),
          ),
        ],
        since: new Date(start - DAY_MS),
      },
      options,
    );
  }

  private async scan(
    workspaceId: string,
    subject: AdPlacementSubject,
    input: {
      urls: Array<string | null | undefined>;
      channels: Array<string | null | undefined>;
      since: Date;
    },
    options: AdPlacementSearchOptions,
  ): Promise<AdPlacementCheckResult> {
    const linkKeys = input.urls.flatMap(
      (url) => (url && placementLinkKey(url)) || [],
    );
    if (!linkKeys.length)
      throw new BadRequestException('AD_PLACEMENT_LINK_MISSING');

    const references = input.channels.flatMap(
      (value) => channelReference(value) ?? [],
    );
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
      orderBy: [
        ...(options.preferNonPublishing
          ? [{ mtprotoPublishingEnabled: 'asc' as const }]
          : []),
        { isPreferredInviteLinkAccount: 'desc' },
        { createdAt: 'asc' },
      ],
    });
    if (!account) throw new BadRequestException('AD_PLACEMENT_ACCOUNT_MISSING');

    const results = await this.mtproto.findPlacementPosts({
      ...this.access.accountCredentials(account),
      channels,
      linkKeys: [...new Set(linkKeys)],
      since: input.since,
    });
    if (results.some((result) => result.flooded)) options.onFlood?.();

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
          ...subject,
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
