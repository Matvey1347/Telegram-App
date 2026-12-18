import { Injectable, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AgentToolRunner } from './agent-tool-runner';
import {
  analyzePostResults,
  mergeInsights,
  type ContentInsights,
} from './content-agent-insights';

export const CONTENT_AGENT_KEY = 'content';
export const CONTENT_PLAN_TOOL = 'proposeContentPlan';
const LOOKBACK_DAYS = 60;
const MAX_POSTS = 500;

/**
 * Content agent, first slice: reads past post results, proposes a plan and stores insights
 * in the decision journal for the next run. It never publishes: publication stays with task 7.
 */
@Injectable()
export class ContentAgentService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runner: AgentToolRunner,
  ) {}

  onModuleInit() {
    // Plan-only tool: returns the proposal; scheduling goes through the publishing flow later.
    this.runner.register(
      CONTENT_PLAN_TOOL,
      (input) => Promise.resolve(input ?? {}),
      { risk: 'safe' },
    );
    this.runner.grant(CONTENT_AGENT_KEY, [CONTENT_PLAN_TOOL]);
  }

  private async previousInsights(
    workspaceId: string,
    telegramChannelId: string,
  ): Promise<ContentInsights | null> {
    const last = await this.prisma.agentDecision.findFirst({
      where: {
        workspaceId,
        agentKey: CONTENT_AGENT_KEY,
        tool: CONTENT_PLAN_TOOL,
        input: {
          path: ['plan', 'telegramChannelId'],
          equals: telegramChannelId,
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const input = last?.input as { insights?: ContentInsights } | null;
    return input?.insights ?? null;
  }

  async advise(workspaceId: string, telegramChannelId: string) {
    const since = new Date(Date.now() - LOOKBACK_DAYS * 24 * 3_600_000);
    const posts = await this.prisma.telegramPost.findMany({
      where: {
        workspaceId,
        telegramChannelId,
        excludeFromAnalytics: false,
        postDate: { gte: since },
      },
      select: { postDate: true, viewsCount: true, hasMedia: true },
      orderBy: { postDate: 'desc' },
      take: MAX_POSTS,
    });
    const insights = mergeInsights(
      await this.previousInsights(workspaceId, telegramChannelId),
      analyzePostResults(posts),
    );
    const plan = {
      telegramChannelId,
      bestHoursUtc: insights.bestHoursUtc,
      preferMedia: insights.mediaLift !== null && insights.mediaLift > 1,
    };
    const hours = insights.bestHoursUtc.map((h) => `${h}:00`).join(', ');
    return this.runner.run({
      workspaceId,
      agentKey: CONTENT_AGENT_KEY,
      tool: CONTENT_PLAN_TOOL,
      reason: hours
        ? `Best UTC hours by median views: ${hours}`
        : 'Not enough post results yet to suggest hours',
      cost: 0,
      budgetLeft: null,
      input: { insights, plan } as unknown as Prisma.InputJsonValue,
    });
  }
}
