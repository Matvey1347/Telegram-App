import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramChannelAdPricingReadService } from '../telegram-channels/telegram-channel-ad-pricing-read.service';
import {
  classifyAudiencePrice,
  pricesFromOffer,
} from './telegram-crm-audience-price';

@Injectable()
export class TelegramCrmAudienceOfferService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pricing: TelegramChannelAdPricingReadService,
  ) {}

  async classify(workspaceId: string, text: string, sentAt: Date) {
    if (!/(?:реклам|advertis|размещен|розміщ|канал)/iu.test(text)) return null;
    // A format is necessary: 24h and 48h prices can differ substantially.
    if (/\b(?:24\s*[/–-]\s*48|48\s*[/–-]\s*24)\b/u.test(text)) return null;
    const h48 = /\b48\s*(?:год|час|ч(?!\p{L})|h(?!\p{L}))/iu.test(text);
    const h24 = /\b24\s*(?:год|час|ч(?!\p{L})|h(?!\p{L}))/iu.test(text);
    if (h48 === h24) return null;
    const format = h48 ? 'h48' : 'h24';
    const allChannels = await this.prisma.telegramChannel.findMany({
      where: { workspaceId },
      select: {
        id: true,
        title: true,
        currentSubscribersCount: true,
        ownViewsPerPost: true,
        internalCpm: true,
        adBaseCpm: true,
        adBaseCurrency: true,
        createdAt: true,
        archivedAt: true,
        isActive: true,
      },
    });
    const historical = allChannels.filter(
      (channel) =>
        (!channel.createdAt || channel.createdAt <= sentAt) &&
        (!channel.archivedAt || channel.archivedAt > sentAt),
    );
    const usingCurrentMembership = !historical.length;
    const channels = usingCurrentMembership
      ? allChannels.filter((channel) => channel.isActive && !channel.archivedAt)
      : historical;
    if (!channels.length) return null;
    const windows = await this.pricing.windowsForChannels(
      workspaceId,
      channels,
      sentAt,
    );
    const missing = channels
      .filter((channel) => !windows.get(channel.id)?.[format]?.postsSampleCount)
      .map((channel) => channel.id);
    const nearest = missing.length
      ? await this.prisma.$queryRaw<
          Array<{ channelId: string; views: number }>
        >(Prisma.sql`
      SELECT channel.id AS "channelId", candidate.views
      FROM "TelegramChannel" channel
      JOIN LATERAL (
        SELECT GREATEST(0, snapshot."viewsCount" - post."manualOwnViews")::int AS views
        FROM (
          (SELECT p.id, p."postDate", p."manualOwnViews" FROM "TelegramPost" p
           WHERE p."workspaceId" = ${workspaceId} AND p."telegramChannelId" = channel.id
             AND p."postDate" <= ${sentAt} AND NOT p."excludeFromAnalytics"
             AND NOT EXISTS (SELECT 1 FROM "TelegramAdSalePlacement" placement WHERE placement."telegramPostId" = p.id)
             AND EXISTS (SELECT 1 FROM "TelegramPostMetricSnapshot" s WHERE s."telegramPostId" = p.id AND s."viewsCount" IS NOT NULL
               AND s."collectedAt" BETWEEN p."postDate" + make_interval(hours => ${format === 'h48' ? 36 : 16})
                 AND p."postDate" + make_interval(hours => ${format === 'h48' ? 60 : 32}))
           ORDER BY p."postDate" DESC, p.id DESC LIMIT 1)
          UNION ALL
          (SELECT p.id, p."postDate", p."manualOwnViews" FROM "TelegramPost" p
           WHERE p."workspaceId" = ${workspaceId} AND p."telegramChannelId" = channel.id
             AND p."postDate" > ${sentAt} AND NOT p."excludeFromAnalytics"
             AND NOT EXISTS (SELECT 1 FROM "TelegramAdSalePlacement" placement WHERE placement."telegramPostId" = p.id)
             AND EXISTS (SELECT 1 FROM "TelegramPostMetricSnapshot" s WHERE s."telegramPostId" = p.id AND s."viewsCount" IS NOT NULL
               AND s."collectedAt" BETWEEN p."postDate" + make_interval(hours => ${format === 'h48' ? 36 : 16})
                 AND p."postDate" + make_interval(hours => ${format === 'h48' ? 60 : 32}))
           ORDER BY p."postDate" ASC, p.id ASC LIMIT 1)
        ) post
        JOIN LATERAL (
          SELECT s."viewsCount" FROM "TelegramPostMetricSnapshot" s
          WHERE s."telegramPostId" = post.id AND s."viewsCount" IS NOT NULL
            AND s."collectedAt" BETWEEN post."postDate" + make_interval(hours => ${format === 'h48' ? 36 : 16})
              AND post."postDate" + make_interval(hours => ${format === 'h48' ? 60 : 32})
          ORDER BY abs(extract(epoch FROM (s."collectedAt" - (post."postDate" + make_interval(hours => ${format === 'h48' ? 48 : 24}))))), s."collectedAt"
          LIMIT 1
        ) snapshot ON TRUE
        ORDER BY abs(extract(epoch FROM (post."postDate" - ${sentAt}))), post.id
        LIMIT 1
      ) candidate ON TRUE
      WHERE channel."workspaceId" = ${workspaceId} AND channel.id IN (${Prisma.join(missing)})
    `)
      : [];
    const nearestByChannel = new Map(
      nearest.map((row) => [row.channelId, row.views]),
    );
    const ready = channels.flatMap((channel) => {
      const window = windows.get(channel.id)?.[format];
      const views = window?.postsSampleCount
        ? window.expectedViews
        : (nearestByChannel.get(channel.id) ?? window?.expectedViews);
      if (
        views == null ||
        channel.internalCpm == null ||
        channel.adBaseCpm == null
      )
        return [];
      return [
        {
          title: channel.title,
          currency: channel.adBaseCurrency,
          internal: (views * Number(channel.internalCpm)) / 1000,
          external: (views * Number(channel.adBaseCpm)) / 1000,
          approximate: !window?.postsSampleCount,
        },
      ];
    });
    const prices = pricesFromOffer(
      text,
      ready,
      !usingCurrentMembership &&
        ready.length === channels.length &&
        !channels.some(
          (channel) => channel.isActive === false && !channel.archivedAt,
        ),
      allChannels.map((channel) => channel.title),
    );
    const side = classifyAudiencePrice(prices);
    return side
      ? {
          side,
          currentCpm: true,
          approximateViews:
            usingCurrentMembership ||
            ready.some((channel) => channel.approximate),
        }
      : null;
  }
}
