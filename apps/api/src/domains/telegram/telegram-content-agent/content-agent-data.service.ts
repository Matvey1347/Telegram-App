import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { localPostingLengthId } from '../telegram-channels/telegram-ai-posting-length-id';
import {
  type AgentPost,
  type AgentRubric,
  DAY,
  MATURE_MS,
  PERIOD_DAYS,
} from './content-agent-metrics';

export type AudienceFlow = { joined: number; left: number } | null;
export type ContentAgentChannel = {
  title: string;
  configuration: Record<string, unknown>;
  rubrics: AgentRubric[];
  spheres: { id: string; name: string }[];
  lengths: { id: string; name: string }[];
};

const list = (value: unknown) =>
  (Array.isArray(value) ? value : []) as Record<string, unknown>[];
const string = (value: unknown) => (typeof value === 'string' ? value : '');

@Injectable()
export class ContentAgentDataService {
  constructor(private readonly prisma: PrismaService) {}

  /** The channels the owner has already handed over to the autopilot. */
  async channels(workspaceId: string) {
    const rows = await this.prisma.telegramAiPostingSettings.findMany({
      where: {
        workspaceId,
        autopilotEnabled: true,
        telegramChannel: { isActive: true },
      },
      orderBy: { createdAt: 'asc' },
      select: {
        telegramChannelId: true,
        telegramChannel: { select: { title: true } },
      },
    });
    return rows.map((row) => ({
      key: row.telegramChannelId,
      title: row.telegramChannel.title,
    }));
  }

  async channel(
    workspaceId: string,
    channelId: string,
  ): Promise<ContentAgentChannel> {
    const row = await this.prisma.telegramAiPostingSettings.findFirst({
      where: { workspaceId, telegramChannelId: channelId },
      select: {
        configuration: true,
        telegramChannel: { select: { title: true } },
      },
    });
    if (!row) throw new Error('CONTENT_AGENT_SETTINGS_REQUIRED');
    const configuration = (row.configuration ?? {}) as Record<string, unknown>;
    const named = (value: unknown) =>
      list(value)
        .map((item) => ({ id: string(item.id), name: string(item.name) }))
        .filter(({ id }) => id);
    return {
      title: row.telegramChannel.title,
      configuration,
      rubrics: configurationRubrics(configuration),
      spheres: named(configuration.spheres),
      lengths: named(configuration.lengths),
    };
  }

  /** Own posts only: ads, mutual promotion and excluded posts say nothing about the content. */
  async posts(
    workspaceId: string,
    channelId: string,
    now: Date,
  ): Promise<AgentPost[]> {
    const since = new Date(now.getTime() - MATURE_MS - 2 * PERIOD_DAYS * DAY);
    const rows = await this.prisma.$queryRaw<
      {
        messageId: string;
        text: string | null;
        postDate: Date;
        views: number | null;
        reactions: number | null;
        forwards: number | null;
        comments: number | null;
        rubricId: string | null;
        draftedAt: Date | null;
      }[]
    >(Prisma.sql`
      SELECT p."telegramMessageId" AS "messageId", left(p.text, 600) AS text, p."postDate",
        p."viewsCount" - p."manualOwnViews" AS views,
        p."reactionsCount" - p."manualOwnReactions" AS reactions,
        p."forwardsCount" AS forwards, p."commentsCount" AS comments,
        m."aiPostingRubricId" AS "rubricId", m."createdAt" AS "draftedAt"
      FROM "TelegramPost" p
      LEFT JOIN "TelegramPostPerformance" f ON f."telegramPostId" = p.id
      LEFT JOIN LATERAL (
        SELECT "aiPostingRubricId", "createdAt" FROM "TelegramManagedPost"
        WHERE "telegramPostId" = p.id AND "aiPostingRubricId" IS NOT NULL LIMIT 1
      ) m ON true
      WHERE p."workspaceId" = ${workspaceId} AND p."telegramChannelId" = ${channelId}
        AND p."postDate" > ${since} AND NOT p."excludeFromAnalytics"
        AND NOT coalesce(f."excludedFromNorm", false)
        AND coalesce(f.origin, '') NOT IN ('AD', 'MUTUAL_PROMO')
        AND NOT EXISTS (SELECT 1 FROM "TelegramAdSalePlacement" a WHERE a."telegramPostId" = p.id)
      ORDER BY p."postDate" DESC LIMIT 2000`);
    return rows.map((row) => ({
      messageId: Number(row.messageId),
      text: row.text ?? '',
      postDate: row.postDate,
      views: row.views,
      reactions: Math.max(0, row.reactions ?? 0),
      forwards: row.forwards ?? 0,
      comments: row.comments ?? 0,
      rubricId: row.rubricId && localPostingLengthId(channelId, row.rubricId),
      draftedAt: row.draftedAt,
    }));
  }

  async audience(
    workspaceId: string,
    channelId: string,
    now: Date,
  ): Promise<{ current: AudienceFlow; previous: AudienceFlow }> {
    const points = await this.prisma.telegramChannelStatsPoint.findMany({
      where: {
        workspaceId,
        telegramChannelId: channelId,
        metric: 'followers_graph',
        date: { gte: new Date(now.getTime() - 2 * PERIOD_DAYS * DAY) },
      },
      select: { date: true, value: true, seriesLabel: true },
    });
    const border = now.getTime() - PERIOD_DAYS * DAY;
    const flow = (recent: boolean): AudienceFlow => {
      const rows = points.filter(
        ({ date }) => date.getTime() >= border === recent,
      );
      const sum = (label: string) =>
        rows
          .filter(({ seriesLabel }) => seriesLabel.toLowerCase() === label)
          .reduce((total, { value }) => total + value, 0);
      // A period with gaps would look like a sudden fall or growth.
      const days = new Set(rows.map(({ date }) => date.getTime())).size;
      return days >= PERIOD_DAYS * 0.7
        ? { joined: sum('joined'), left: sum('left') }
        : null;
    };
    return { current: flow(true), previous: flow(false) };
  }
}

export const configurationLanguage = (configuration: Record<string, unknown>) =>
  string(configuration.language);

export function configurationRubrics(
  configuration: Record<string, unknown>,
): AgentRubric[] {
  return list(configuration.rubrics)
    .map((item) => ({
      id: string(item.id),
      name: string(item.name),
      emoji: string(item.emoji),
      description: string(item.description),
      goal: string(item.goal),
      sphereId: string(item.sphereId) || null,
      lengthIds: Array.isArray(item.lengthIds)
        ? item.lengthIds.filter((id): id is string => typeof id === 'string')
        : [],
    }))
    .filter(({ id, name }) => id && name);
}
