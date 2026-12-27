import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  hasWorkspacePermission,
  type PublicationSummary,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import {
  AI_POSTING_COST_PERIOD_DAYS,
  aiPostingCostPeriodStart,
  costPerReadyPost,
  readyPostCostColumns,
  utcDate,
  type ReadyPostCostRow,
} from './telegram-ai-posting-ready-post-cost';
import { TelegramChannelCatalogListService } from './telegram-channel-catalog-list.service';
import { scheduledTransportSql } from './telegram-scheduled-post-transport';

type PostsRow = {
  channelId: string;
  drafts: number;
  scheduledByBot: number;
  scheduledByBotUntil: Date | null;
  scheduledInTelegram: number;
  scheduledUnknown: number;
};

type CostRow = ReadyPostCostRow & { channelId: string };

/** Drafts, the bot's queue and the price of a post for every channel: a fixed number of reads for any number of channels. */
@Injectable()
export class TelegramPublicationSummaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly catalog: TelegramChannelCatalogListService,
  ) {}

  async read(userId: string, now = new Date()): Promise<PublicationSummary> {
    const access = await this.authorization.context(userId);
    const { workspaceId } = access;
    const withCost = hasWorkspacePermission(access, 'operations.viewAiUsage');
    const channels = await this.catalog.selectOptions(userId, { owned: true });
    const cost = withCost
      ? {
          cost: { currency: 'USD' as const, days: AI_POSTING_COST_PERIOD_DAYS },
        }
      : {};
    if (!channels.length) return { ...cost, channels: [] };
    const ids = Prisma.join(channels.map(({ id }) => id));
    const today = utcDate(now);
    const [posts, costs] = await Promise.all([
      this.prisma.$queryRaw<PostsRow[]>(Prisma.sql`
        SELECT p."telegramChannelId" AS "channelId",
          COUNT(*) FILTER (WHERE p.status = 'DRAFT')::int AS drafts,
          COUNT(*) FILTER (WHERE sender = 'BOT')::int AS "scheduledByBot",
          MAX(p."scheduledAt") FILTER (WHERE sender = 'BOT') AS "scheduledByBotUntil",
          COUNT(*) FILTER (WHERE sender = 'MTPROTO')::int AS "scheduledInTelegram",
          COUNT(*) FILTER (WHERE sender = 'UNKNOWN')::int AS "scheduledUnknown"
        FROM "TelegramManagedPost" p
        CROSS JOIN LATERAL (SELECT CASE WHEN p.status = 'SCHEDULED' THEN ${scheduledTransportSql} END AS sender) s
        WHERE p."workspaceId" = ${workspaceId} AND p."telegramChannelId" IN (${ids})
          AND (p.status = 'DRAFT' OR (p.status = 'SCHEDULED' AND p."scheduledAt" > ${now}))
        GROUP BY 1`),
      withCost
        ? this.prisma.$queryRaw<CostRow[]>(Prisma.sql`
        SELECT g."telegramChannelId" AS "channelId", ${readyPostCostColumns}
        FROM "TelegramAiPostingGeneration" g
        WHERE g."workspaceId" = ${workspaceId} AND g."telegramChannelId" IN (${ids})
          AND g."createdAt" >= ${aiPostingCostPeriodStart(today)}
          AND g."createdAt" < ${new Date(today.getTime() + 24 * 60 * 60 * 1000)}
        GROUP BY 1`)
        : Promise.resolve<CostRow[]>([]),
    ]);
    const postsOf = new Map(posts.map((row) => [row.channelId, row] as const));
    const costOf = new Map(costs.map((row) => [row.channelId, row] as const));
    return {
      ...cost,
      channels: channels.map((channel) => {
        const row = postsOf.get(channel.id);
        const generated = costOf.get(channel.id);
        return {
          id: channel.id,
          title: channel.title,
          photoUrl: channel.photoUrl ?? null,
          currentSubscribersCount: channel.currentSubscribersCount ?? null,
          isTest: channel.isTest,
          canPostMessages: channel.canPostMessages,
          drafts: row?.drafts ?? 0,
          scheduledByBot: row?.scheduledByBot ?? 0,
          scheduledByBotUntil: row?.scheduledByBotUntil?.toISOString() ?? null,
          scheduledInTelegram: row?.scheduledInTelegram ?? 0,
          scheduledUnknown: row?.scheduledUnknown ?? 0,
          ...(withCost
            ? {
                postCost: {
                  generated: Number(generated?.readyPosts ?? 0),
                  average: generated ? costPerReadyPost(generated) : null,
                },
              }
            : {}),
        };
      }),
    };
  }
}
