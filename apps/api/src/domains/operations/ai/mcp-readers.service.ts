import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import type { McpListArgs, McpReaders } from './mcp-readonly-tools';

/**
 * Read adapters behind the MCP tools: always filtered by the session workspace,
 * bounded by `take`, and limited to non-secret list fields (no invite links, tokens, contacts).
 */
@Injectable()
export class McpReadersService implements McpReaders {
  constructor(private readonly prisma: PrismaService) {}

  listChannels = (workspaceId: string, { limit }: McpListArgs) =>
    this.prisma.telegramChannel.findMany({
      where: { workspaceId, archivedAt: null },
      select: {
        id: true,
        title: true,
        username: true,
        niche: true,
        language: true,
        currentSubscribersCount: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });

  listAdCampaigns = (workspaceId: string, { limit }: McpListArgs) =>
    this.prisma.adCampaign.findMany({
      where: { workspaceId },
      select: {
        id: true,
        title: true,
        status: true,
        telegramChannelId: true,
        currency: true,
        price: true,
        joinedCount: true,
        placementDate: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });

  listDeals = (workspaceId: string, { limit }: McpListArgs) =>
    this.prisma.telegramAdSale.findMany({
      where: { workspaceId },
      select: {
        id: true,
        title: true,
        status: true,
        crmDealStage: true,
        settlementCurrency: true,
        expectedCloseAt: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });

  listPublications = (workspaceId: string, { limit }: McpListArgs) =>
    this.prisma.telegramManagedPost.findMany({
      where: { workspaceId },
      select: {
        id: true,
        title: true,
        status: true,
        telegramChannelId: true,
        scheduledAt: true,
        publishedAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });

  listChannelMetrics = (workspaceId: string, { limit }: McpListArgs) =>
    this.prisma.telegramChannelDailyStats.findMany({
      where: { telegramChannel: { workspaceId } },
      select: {
        telegramChannelId: true,
        date: true,
        subscribersCount: true,
        joinedCount: true,
        leftCount: true,
        netGrowthCount: true,
        viewsCount: true,
        reactionsCount: true,
        forwardsCount: true,
      },
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
      take: limit,
    });
}
