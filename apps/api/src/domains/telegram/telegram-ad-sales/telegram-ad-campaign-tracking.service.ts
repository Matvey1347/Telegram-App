import { Injectable, NotFoundException } from '@nestjs/common';
import type { AdCampaignTracking } from '@telegram-system/shared';
import { buildStableTelegramPostUrl } from '@api/telegram/shared/imports/telegram-post-url';
import { PrismaService } from '../../../prisma/prisma.service';

@Injectable()
export class TelegramAdCampaignTrackingService {
  constructor(private readonly prisma: PrismaService) {}

  async getCampaign(
    workspaceId: string,
    saleId: string,
  ): Promise<AdCampaignTracking> {
    const sale = await this.prisma.telegramAdSale.findFirst({
      where: { id: saleId, workspaceId },
      select: {
        advertiserName: true,
        advertiserNameSnapshot: true,
        advertiserCompanySnapshot: true,
        advertiser: {
          select: {
            id: true,
            workspaceId: true,
            displayName: true,
            companyName: true,
          },
        },
        placements: {
          where: { workspaceId, telegramChannel: { workspaceId } },
          orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            status: true,
            publishedAt: true,
            deletedAt: true,
            actualViewsFinal: true,
            telegramChannel: {
              select: { id: true, title: true, telegramChatId: true },
            },
            telegramPost: {
              select: {
                id: true,
                workspaceId: true,
                telegramChannelId: true,
                telegramMessageId: true,
                viewsCount: true,
              },
            },
            managedPost: {
              select: {
                workspaceId: true,
                telegramChannelId: true,
                status: true,
                telegramIdVerificationStatus: true,
                telegramMessageIds: true,
              },
            },
          },
        },
      },
    });
    if (!sale) throw new NotFoundException('Telegram ad sale not found');

    const channels = new Map<
      string,
      {
        title: string;
        placements: number;
        viewsByPost: Map<string, number>;
      }
    >();
    let published = 0;
    const placements = sale.placements.map((row) => {
      const { id: channelId, title, telegramChatId } = row.telegramChannel;
      const { telegramPost, managedPost } = row;
      const post =
        telegramPost?.workspaceId === workspaceId &&
        telegramPost.telegramChannelId === channelId &&
        (!managedPost ||
          (managedPost.workspaceId === workspaceId &&
            managedPost.telegramChannelId === channelId &&
            managedPost.status === 'PUBLISHED' &&
            managedPost.telegramIdVerificationStatus === 'VERIFIED' &&
            managedPost.telegramMessageIds.includes(
              telegramPost.telegramMessageId,
            )))
          ? telegramPost
          : null;
      const publishedAt = row.publishedAt?.toISOString() ?? null;
      const finalViews =
        row.deletedAt || row.status === 'COMPLETED'
          ? row.actualViewsFinal
          : null;
      const viewsFinal = publishedAt !== null && finalViews !== null;
      const views = publishedAt
        ? (finalViews ?? post?.viewsCount ?? null)
        : null;
      if (publishedAt) {
        published += 1;
        let channel = channels.get(channelId);
        if (!channel) {
          channel = { title, placements: 0, viewsByPost: new Map() };
          channels.set(channelId, channel);
        }
        channel.placements += 1;
        if (views !== null) {
          const key = post ? `post:${post.id}` : `placement:${row.id}`;
          channel.viewsByPost.set(
            key,
            Math.max(channel.viewsByPost.get(key) ?? 0, views),
          );
        }
      }
      return {
        id: row.id,
        channelId,
        status: row.status,
        publishedAt,
        deletedAt: row.deletedAt?.toISOString() ?? null,
        views,
        viewsFinal,
        postUrl:
          publishedAt && !row.deletedAt
            ? buildStableTelegramPostUrl({
                telegramChatId,
                messageId: post?.telegramMessageId,
              })
            : null,
      };
    });
    const channelSummaries = [...channels].map(
      ([channelId, { title, placements, viewsByPost }]) => ({
        channelId,
        title,
        placements,
        views: sumKnownViews(viewsByPost.values()),
      }),
    );
    const advertiser =
      sale.advertiser?.workspaceId === workspaceId ? sale.advertiser : null;
    return {
      saleId,
      advertiser: {
        id: advertiser?.id ?? null,
        name:
          advertiser?.displayName ??
          sale.advertiserNameSnapshot ??
          sale.advertiserName,
        companyName: advertiser?.companyName ?? sale.advertiserCompanySnapshot,
      },
      totals: {
        views: sumKnownViews(channelSummaries.map((channel) => channel.views)),
        placements: placements.length,
        published,
      },
      channels: channelSummaries,
      placements,
    };
  }
}

function sumKnownViews(values: Iterable<number | null>) {
  let total: number | null = null;
  for (const views of values) {
    if (views !== null) total = (total ?? 0) + views;
  }
  return total;
}
