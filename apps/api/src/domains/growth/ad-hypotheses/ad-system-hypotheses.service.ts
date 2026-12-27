import { Prisma } from '@prisma/client';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { AdCampaignResultMoney } from '@telegram-system/shared';
import { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { iconToResolvedEmoji } from '../../../common/icons/resolved-emoji';
import { withWorkspaceMemberAvatar } from '../../../common/workspace-member-presentation';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  createPaginatedResponse,
  normalizePagination,
} from '../../../common/pagination/pagination.utils';
import { parseAdsChannelIds } from '../ads-channel-scope';
import { TELEGRAM_IMPORTED_SYSTEM_GROUP_ICON_IMAGE_URL } from '../../telegram/telegram-channels/telegram-channels.internal';
import { loadCampaignListHistorySummaries } from '../ad-campaigns/ad-campaign-list-history-summary';
import { countCampaignLinks, type CountedCampaign } from '../ad-campaigns/ad-campaign-effective-windows';
import { valueCampaignResults, type CampaignMoneyInput } from '../ad-campaigns/ad-campaign-result-money';
import { campaignAttributed, type HypothesisValuation } from './ad-hypothesis-summary';
import { AD_HYPOTHESIS_LIST_SELECT } from './ad-hypothesis-read-selects';
import { AdHypothesisQueryDto } from './dto/ad-hypothesis-query.dto';
import {
  buildAdHypothesisListWhere,
  OWNED_AD_HYPOTHESIS_CHANNEL_WHERE,
} from './ad-hypothesis-list-query';

export type SystemHypothesisInputs = {
  requestedChannelIds: string[];
  channels: any[];
  networks: any[];
  campaigns: any[];
};

type CampaignSpend = Omit<CampaignMoneyInput, 'costAmount' | 'analytics'> & CountedCampaign & {
  id: string;
  price: { toString(): string };
  inviteLinks: Parameters<typeof loadCampaignListHistorySummaries>[2][number]['inviteLinks'];
};

@Injectable()
export class AdSystemHypothesesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly conversion: CurrencyConversionService = new CurrencyConversionService(prisma),
  ) {}

  async valueCampaigns(
    workspaceId: string,
    currency: string | undefined,
    campaigns: CampaignSpend[],
    known?: HypothesisValuation,
    includeHistory = false,
  ): Promise<HypothesisValuation | undefined> {
    if (!currency) return undefined;
    const results = new Map(known?.results);
    const unique = [...new Map(campaigns.map((row) => [row.id, row])).values()]
      .filter(({ id }) => !results.has(id));
    const batchSize = 500;
    for (let offset = 0; offset < unique.length; offset += batchSize) {
      const batch = unique.slice(offset, offset + batchSize);
      const history = includeHistory
        ? await loadCampaignListHistorySummaries(this.prisma, workspaceId, batch.filter((row) => !row.linksNarrowed))
        : undefined;
      const amounts = await valueCampaignResults(
        this.conversion,
        workspaceId,
        currency,
        batch.map((campaign) => ({
          ...campaign,
          costAmount: Number(campaign.price),
          analytics: { attributedCount: campaign.countsUnavailable ? null : campaignAttributed(campaign) },
          inviteLinkHistorySummary: history?.get(campaign.id),
        })),
      );
      batch.forEach(({ id }, index) => results.set(id, amounts[index]));
    }
    return { currency, results };
  }

  async resolveInviteLinkHistoryScope(
    workspaceId: string,
    hypothesisId: string,
  ) {
    if (!hypothesisId.startsWith('system:')) return null;

    let name = 'All channels';
    let channelIds: string[] | null = null;
    if (hypothesisId.startsWith('system:channel:')) {
      const channelId = hypothesisId.slice('system:channel:'.length);
      const channel = await this.prisma.telegramChannel.findFirst({
        where: {
          id: channelId,
          workspaceId,
          ...OWNED_AD_HYPOTHESIS_CHANNEL_WHERE,
        },
        select: { id: true, title: true },
      });
      if (!channel) throw new NotFoundException('System hypothesis not found');
      name = channel.title;
      channelIds = [channel.id];
    } else if (hypothesisId.startsWith('system:network:')) {
      const networkId = hypothesisId.slice('system:network:'.length);
      const network = await this.prisma.telegramChannelNetwork.findFirst({
        where: { id: networkId, workspaceId },
        select: {
          name: true,
          channels: {
            where: {
              telegramChannel: OWNED_AD_HYPOTHESIS_CHANNEL_WHERE,
            },
            select: { telegramChannelId: true },
          },
        },
      });
      if (!network) throw new NotFoundException('System hypothesis not found');
      name = `Network: ${network.name}`;
      channelIds = network.channels.map((row) => row.telegramChannelId);
    } else if (hypothesisId !== 'system:all-channels') {
      throw new NotFoundException('System hypothesis not found');
    }

    const campaigns = await this.prisma.adCampaign.findMany({
      where: {
        workspaceId,
        telegramChannel: OWNED_AD_HYPOTHESIS_CHANNEL_WHERE,
        ...(channelIds ? { telegramChannelId: { in: channelIds } } : {}),
      },
      select: {
        id: true,
        telegramChannelId: true,
        inviteLinks: {
          select: {
            id: true,
            name: true,
            url: true,
            joinedCount: true,
            requestedCount: true,
            isRevoked: true,
          },
        },
      },
    });
    return { id: hypothesisId, name, campaigns };
  }

  async load(
    workspaceId: string,
    query: AdHypothesisQueryDto,
  ): Promise<SystemHypothesisInputs> {
    const requestedChannelIds = parseAdsChannelIds(query.telegramChannelIds);
    const channelFilter = requestedChannelIds.length
      ? { id: { in: requestedChannelIds } }
      : {};
    const [channels, networks, campaigns] = await Promise.all([
      this.prisma.telegramChannel.findMany({
        where: {
          workspaceId,
          ...OWNED_AD_HYPOTHESIS_CHANNEL_WHERE,
          ...channelFilter,
        },
        select: {
          id: true,
          title: true,
          username: true,
          photoUrl: true,
          targetCpaFrom: true,
          targetCpa: true,
          acceptableCpaFrom: true,
          acceptableCpa: true,
          stopCpaFrom: true,
          stopCpa: true,
          assignedMemberId: true,
          assignedMember: WorkspaceService.assignedMemberInclude,
          createdAt: true,
          updatedAt: true,
        },
        orderBy: [{ title: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.telegramChannelNetwork.findMany({
        where: { workspaceId },
        select: {
          id: true,
          name: true,
          iconId: true,
          icon: true,
          assignedMemberId: true,
          assignedMember: WorkspaceService.assignedMemberInclude,
          createdAt: true,
          updatedAt: true,
          channels: {
            where: {
              telegramChannel: {
                ...OWNED_AD_HYPOTHESIS_CHANNEL_WHERE,
                ...channelFilter,
              },
            },
            select: { telegramChannelId: true },
          },
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.adCampaign.findMany({
        where: {
          workspaceId,
          telegramChannel: OWNED_AD_HYPOTHESIS_CHANNEL_WHERE,
          ...(requestedChannelIds.length
            ? { telegramChannelId: { in: requestedChannelIds } }
            : {}),
        },
        select: AD_HYPOTHESIS_LIST_SELECT.campaigns.select.adCampaign.select,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    ]);
    const counted = await countCampaignLinks(this.prisma, workspaceId, campaigns);
    return { requestedChannelIds, channels, networks, campaigns: await withMembershipObservations(this.prisma, workspaceId, counted) };
  }

  async listPage(
    workspaceId: string,
    query: AdHypothesisQueryDto,
    summarizeCampaign: (campaign: any, result?: AdCampaignResultMoney) => any,
    aggregateSummary: (summaries: any[], channel?: any, displayCurrency?: string) => any,
    enrichManualHypothesis: (hypothesis: any, valuation?: HypothesisValuation) => any,
  ) {
    const pagination = normalizePagination(query);
    const where = buildAdHypothesisListWhere(workspaceId, query);
    // System hypotheses are generated for scopes, not explicitly created by a
    // user. A scope without campaigns has no hypothesis to evaluate and only
    // obscures the real rows in the Ads view.
    const input = await this.load(workspaceId, query);
    const systemValuation = await this.valueCampaigns(workspaceId, query.displayCurrency, input.campaigns);
    const systemRows = buildSystemHypothesisRows(
      input,
      query,
      (campaign) => summarizeCampaign(campaign, systemValuation?.results.get(campaign.id)),
      (summaries, channel) => aggregateSummary(summaries, channel, systemValuation?.currency),
    ).filter((row) => row.summary.campaignsCount > 0);
    const visibleSystemRows = systemRows.slice(
      pagination.skip,
      pagination.skip + pagination.take,
    );
    const manualSkip = Math.max(0, pagination.skip - systemRows.length);
    const manualTake = Math.max(0, pagination.take - visibleSystemRows.length);
    const [storedRows, manualTotal] = await Promise.all([
      this.prisma.adHypothesis.findMany({
        where,
        select: AD_HYPOTHESIS_LIST_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: manualSkip,
        take: manualTake,
      }),
      this.prisma.adHypothesis.count({ where }),
    ]);
    const manualRows = await countHypothesisCampaigns(this.prisma, workspaceId, storedRows);
    const manualValuation = await this.valueCampaigns(
      workspaceId,
      query.displayCurrency,
      query.displayCurrency
        ? manualRows.flatMap((row) => row.campaigns.map(({ adCampaign }) => adCampaign))
        : [],
      systemValuation,
    );
    return createPaginatedResponse(
      [...visibleSystemRows, ...manualRows.map((row) => enrichManualHypothesis(row, manualValuation))],
      manualTotal + systemRows.length,
      pagination,
    );
  }
}

/** The campaigns of these hypotheses, counted the way the campaign list counts them. */
export async function countHypothesisCampaigns<H extends { campaigns?: Array<{ adCampaign: any }> }>(
  prisma: PrismaService,
  workspaceId: string,
  hypotheses: H[],
): Promise<H[]> {
  const stored: any[] = hypotheses.flatMap((row) => (row.campaigns ?? []).map(({ adCampaign }) => adCampaign));
  const campaigns = await countCampaignLinks(prisma, workspaceId, stored);
  const counted = new Map((await withMembershipObservations(prisma, workspaceId, campaigns)).map((row) => [row.id, row]));
  return hypotheses.map((row) => ({
    ...row,
    campaigns: (row.campaigns ?? []).map((link) => ({ ...link, adCampaign: counted.get(link.adCampaign.id) })),
  }));
}

/** A rate can only use recorded joins and leaves as one cohort. Narrowed
 * campaign windows cannot safely use whole-link membership records. */
async function withMembershipObservations<C extends { inviteLinks?: Array<{ id: string }>; linksNarrowed?: boolean }>(
  prisma: PrismaService, workspaceId: string, campaigns: C[],
) {
  const ids = [...new Set(campaigns.filter((campaign) => !campaign.linksNarrowed)
    .flatMap((campaign) => (campaign.inviteLinks ?? []).map(({ id }) => id)))];
  if (!ids.length) return campaigns.map((campaign) => ({ ...campaign, membershipObservation: null }));
  const rows = await prisma.$queryRaw<Array<{ inviteLinkId: string; joined: bigint; left: bigint }>>`
    SELECT "inviteLinkId", COUNT(*) AS "joined", COUNT(*) FILTER (WHERE "leftAt" IS NOT NULL) AS "left"
    FROM "TelegramInviteLinkMember"
    WHERE "workspaceId" = ${workspaceId} AND "inviteLinkId" IN (${Prisma.join(ids)})
    GROUP BY "inviteLinkId"
  `;
  const totals = new Map(rows.map((row) => [row.inviteLinkId, {
    joined: Number(row.joined), left: Number(row.left),
  }]));
  return campaigns.map((campaign) => {
    const observations = campaign.linksNarrowed ? [] : (campaign.inviteLinks ?? []).flatMap(({ id }) => {
      const item = totals.get(id);
      return item ? [item] : [];
    });
    return { ...campaign, membershipObservation: observations.length ? {
      joined: observations.reduce((sum, item) => sum + item.joined, 0),
      left: observations.reduce((sum, item) => sum + item.left, 0),
    } : null };
  });
}

export function buildSystemHypothesisRows(
  input: SystemHypothesisInputs,
  query: AdHypothesisQueryDto,
  summarizeCampaign: (campaign: any) => any,
  aggregateSummary: (summaries: any[], channel?: any) => any,
) {
  const campaignSummaries = input.campaigns.map(summarizeCampaign);
  const summariesByChannel = new Map<string, any[]>();
  for (const summary of campaignSummaries) {
    const channelId = summary.targetChannel?.id;
    if (!channelId) continue;
    summariesByChannel.set(channelId, [
      ...(summariesByChannel.get(channelId) ?? []),
      summary,
    ]);
  }
  const now = new Date();
  const makeRow = ({ summaries, channel = null, ...row }: any) => {
    const summary = aggregateSummary(summaries, channel);
    return {
      description: null,
      status: 'testing',
      conclusion: null,
      iconId: null,
      icon: null,
      createdAt: now,
      updatedAt: now,
      ...row,
      iconPresentation: row.iconPresentation ?? iconToResolvedEmoji(row.icon),
      telegramChannelId: channel?.id ?? null,
      telegramChannel: channel,
      assignedMember: withWorkspaceMemberAvatar(row.assignedMember),
      isSystem: true,
      allCampaignsExcludedFromAnalytics:
        summaries.length > 0 &&
        summaries.every((campaign: any) => campaign.excludeFromAnalytics),
      excludedCampaignsCount: summaries.filter((campaign: any) =>
        Boolean(campaign.excludeFromAnalytics),
      ).length,
      campaignsCount: summary.campaignsCount,
      summary,
    };
  };
  const rows: any[] = [];
  if (!input.requestedChannelIds.length) {
    rows.push(
      makeRow({
        id: 'system:all-channels',
        name: 'All channels',
        systemScope: { kind: 'all_channels' },
        iconPresentation: { type: 'image', id: 'telegram-system-all-network', name: 'Telegram', url: TELEGRAM_IMPORTED_SYSTEM_GROUP_ICON_IMAGE_URL },
        summaries: campaignSummaries,
      }),
    );
  }
  for (const channel of input.channels) {
    rows.push(
      makeRow({
        id: `system:channel:${channel.id}`,
        name: channel.title,
        systemScope: { kind: 'channel', channelId: channel.id },
        summaries: summariesByChannel.get(channel.id) ?? [],
        channel,
        assignedMemberId: channel.assignedMemberId,
        assignedMember: channel.assignedMember,
        createdAt: channel.createdAt,
        updatedAt: channel.updatedAt,
      }),
    );
  }
  for (const network of input.networks) {
    const channelIds = network.channels.map(
      (member: any) => member.telegramChannelId,
    );
    if (!channelIds.length) continue;
    rows.push(
      makeRow({
        id: `system:network:${network.id}`,
        name: `Network: ${network.name}`,
        systemScope: { kind: 'network', networkId: network.id, channelIds },
        summaries: channelIds.flatMap(
          (channelId: string) => summariesByChannel.get(channelId) ?? [],
        ),
        icon: network.icon,
        iconId: network.iconId,
        assignedMemberId: network.assignedMemberId,
        assignedMember: network.assignedMember,
        createdAt: network.createdAt,
        updatedAt: network.updatedAt,
      }),
    );
  }
  const search = query.search?.trim().toLocaleLowerCase();
  return search
    ? rows.filter((row) =>
        `${row.name} ${row.telegramChannel?.username ?? ''}`
          .toLocaleLowerCase()
          .includes(search),
      )
    : rows;
}
