import { Injectable, NotFoundException } from '@nestjs/common';
import type { AdCampaignTracking } from '@telegram-system/shared';
import { buildStableTelegramPostUrl } from '@api/telegram/shared/imports/telegram-post-url';
import { PrismaService } from '../../../prisma/prisma.service';
import { snapshotPublishedPlacementCreative } from './domain/placement-creative';
import {
  campaignTimeline,
  readCampaignHistory,
} from './telegram-ad-campaign-history';

type Group = { placements: number; viewsByPost: Map<string, number> };
type Creative = Pick<
  AdCampaignTracking['creatives'][number],
  'key' | 'preview' | 'mediaKind'
>;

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
            creativeKey: true,
            creativeSnapshot: true,
            telegramChannel: {
              select: { id: true, title: true, telegramChatId: true },
            },
          },
        },
      },
    });
    if (!sale) throw new NotFoundException('Telegram ad sale not found');

    const observed = sale.placements.some((row) => row.publishedAt)
      ? await readCampaignHistory(this.prisma, workspaceId, saleId)
      : [];
    const byPlacement = new Map(
      observed.map((post) => [post.placementId, post]),
    );
    const channels = new Map<string, Group & { title: string }>();
    const creatives = new Map<string, Group & Creative>();
    let published = 0;
    const entries = sale.placements.map((row) => {
      const { id: channelId, title, telegramChatId } = row.telegramChannel;
      const publishedAt = row.publishedAt?.toISOString() ?? null;
      const post = publishedAt ? byPlacement.get(row.id) : undefined;
      const postKey = post ? `post:${post.id}` : `placement:${row.id}`;
      const series = post?.series ?? [];
      const creative = campaignCreative(
        row.creativeKey,
        row.creativeSnapshot,
        post,
      );
      const finalViews =
        row.deletedAt || row.status === 'COMPLETED'
          ? row.actualViewsFinal
          : null;
      const viewsFinal = publishedAt !== null && finalViews !== null;
      const views = publishedAt
        ? (finalViews ??
          (row.deletedAt ? series.at(-1)?.views : null) ??
          post?.viewsCount ??
          series.at(-1)?.views ??
          null)
        : null;
      if (publishedAt) {
        published += 1;
        addToGroup(channels, channelId, { title }, postKey, views);
        if (creative)
          addToGroup(creatives, creative.key, creative, postKey, views);
      }
      return {
        postKey,
        series,
        placement: {
          id: row.id,
          channelId,
          status: row.status,
          publishedAt,
          deletedAt: row.deletedAt?.toISOString() ?? null,
          creativeKey: creative?.key ?? null,
          views,
          viewsFinal,
          postUrl:
            publishedAt && !row.deletedAt
              ? buildStableTelegramPostUrl({
                  telegramChatId,
                  messageId: post?.telegramMessageId,
                })
              : null,
          series,
        },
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
        placements: entries.length,
        published,
      },
      timeline: campaignTimeline(entries),
      channels: channelSummaries,
      creatives: [...creatives.values()].map(({ viewsByPost, ...group }) => ({
        ...group,
        views: sumKnownViews(viewsByPost.values()),
      })),
      placements: entries.map(({ placement }) => placement),
    };
  }
}

function campaignCreative(
  key: string | null,
  snapshot: unknown,
  post: Parameters<typeof snapshotPublishedPlacementCreative>[0] | undefined,
): Creative | null {
  const observed = post && snapshotPublishedPlacementCreative(post);
  if (
    key &&
    snapshot &&
    typeof snapshot === 'object' &&
    'preview' in snapshot &&
    typeof snapshot.preview === 'string'
  ) {
    const mediaKind =
      'mediaKind' in snapshot && typeof snapshot.mediaKind === 'string'
        ? snapshot.mediaKind
        : null;
    if (
      !observed?.creativeKey ||
      (snapshot.preview === observed.creativeSnapshot.preview &&
        mediaKind?.toUpperCase() ===
          observed.creativeSnapshot.mediaKind?.toUpperCase())
    ) {
      return { key, preview: snapshot.preview, mediaKind };
    }
  }
  return observed?.creativeKey
    ? { key: observed.creativeKey, ...observed.creativeSnapshot }
    : null;
}

function addToGroup<T>(
  groups: Map<string, Group & T>,
  key: string,
  label: T,
  postKey: string,
  views: number | null,
) {
  const group = groups.get(key) ?? {
    ...label,
    placements: 0,
    viewsByPost: new Map<string, number>(),
  };
  group.placements += 1;
  if (views !== null)
    group.viewsByPost.set(
      postKey,
      Math.max(group.viewsByPost.get(postKey) ?? 0, views),
    );
  groups.set(key, group);
}

function sumKnownViews(values: Iterable<number | null>) {
  let total: number | null = null;
  for (const views of values) {
    if (views !== null) total = (total ?? 0) + views;
  }
  return total;
}
