import {
  BadGatewayException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { randomUUID } from 'node:crypto';
import { AgentToolRunner } from './agent-tool-runner';
import { AiGateway } from './ai-gateway';
import { UNTRUSTED_DATA_RULE, wrapUntrusted } from './untrusted-content';
import {
  analyzePostResults,
  analyzeRetention,
  mergeInsights,
  type ContentInsights,
} from './content-agent-insights';
import {
  checkContentDraft,
  type ContentDraft,
} from './content-agent-draft-check';

export const CONTENT_AGENT_KEY = 'content';
export const CONTENT_PLAN_TOOL = 'proposeContentPlan';
export const CONTENT_REVIEW_TOOL = 'reviewContentDraft';
const LOOKBACK_DAYS = 60;
const MAX_POSTS = 500;
const MAX_RETENTION_POINTS = 400;
const CHURN_ALERT_RATIO = 0.5;

/**
 * Content agent, first slice: reads past post results, proposes a plan and stores insights
 * in the decision journal for the next run. It never publishes: publication stays with task 7.
 */
@Injectable()
export class ContentAgentService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runner: AgentToolRunner,
    private readonly gateway: AiGateway,
  ) {}

  onModuleInit() {
    // Plan-only tool: returns the proposal; scheduling goes through the publishing flow later.
    this.runner.register(
      CONTENT_PLAN_TOOL,
      (input) => Promise.resolve(input ?? {}),
      { risk: 'safe' },
    );
    this.runner.register(
      CONTENT_REVIEW_TOOL,
      (input) => Promise.resolve(input ?? {}),
      { risk: 'safe' },
    );
    this.runner.grant(CONTENT_AGENT_KEY, [
      CONTENT_PLAN_TOOL,
      CONTENT_REVIEW_TOOL,
    ]);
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

  async assertChannelInWorkspace(
    workspaceId: string,
    telegramChannelId: string,
  ) {
    const channel = await this.prisma.telegramChannel.findFirst({
      where: { id: telegramChannelId, workspaceId },
      select: { id: true },
    });
    if (!channel) throw new NotFoundException('Telegram channel not found');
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
    const points = await this.prisma.telegramChannelStatsPoint.findMany({
      where: {
        workspaceId,
        telegramChannelId,
        metric: 'followers_graph',
        date: { gte: since },
      },
      select: { date: true, seriesLabel: true, value: true },
      orderBy: { date: 'desc' },
      take: MAX_RETENTION_POINTS,
    });
    const insights = mergeInsights(
      await this.previousInsights(workspaceId, telegramChannelId),
      {
        ...analyzePostResults(posts),
        churnRatio: analyzeRetention(points),
      },
    );
    const plan = {
      telegramChannelId,
      bestHoursUtc: insights.bestHoursUtc,
      preferMedia: insights.mediaLift !== null && insights.mediaLift > 1,
      retentionAlert: (insights.churnRatio ?? 0) >= CHURN_ALERT_RATIO,
    };
    const hours = insights.bestHoursUtc.map((h) => `${h}:00`).join(', ');
    const decision = await this.runner.run({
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
    // At L1 the runner only journals; the plan is returned so a screen can show it.
    return { plan, decision };
  }

  /** Checks a draft against the last learned insights; advice only, the draft is never changed or sent. */
  async checkDraft(
    workspaceId: string,
    telegramChannelId: string,
    draft: ContentDraft,
  ) {
    const check = checkContentDraft(
      draft,
      await this.previousInsights(workspaceId, telegramChannelId),
    );
    const decision = await this.runner.run({
      workspaceId,
      agentKey: CONTENT_AGENT_KEY,
      tool: CONTENT_REVIEW_TOOL,
      reason: check.ok
        ? `Draft passed with ${check.issues.length} hints`
        : `Draft has errors: ${check.issues.map((i) => i.code).join(', ')}`,
      cost: 0,
      budgetLeft: null,
      input: {
        telegramChannelId,
        check,
      } as unknown as Prisma.InputJsonValue,
    });
    return { check, decision };
  }

  /**
   * Writes a draft text with the AI from the learned insights. The result is only checked and
   * returned: publication stays with task 7 and a person.
   */
  async generateDraft(
    userId: string,
    workspaceId: string,
    telegramChannelId: string,
    topic: string,
  ) {
    const insights = await this.previousInsights(
      workspaceId,
      telegramChannelId,
    );
    const budget = await this.prisma.telegramAiPostingSettings.findFirst({
      where: { workspaceId, telegramChannelId },
      select: { aiDailyBudget: true, aiMonthlyBudget: true },
    });
    const hours = insights?.bestHoursUtc.map((h) => `${h}:00`).join(', ');
    const instructions = [
      'Write one Telegram channel post draft about the topic. Reply with the post text only.',
      'Keep it under 1000 characters; no hashtags spam, no invented facts.',
      insights?.mediaLift && insights.mediaLift > 1
        ? 'Posts with media performed better: write a caption that fits an image.'
        : '',
      hours
        ? `Best publishing hours (UTC) were ${hours}; do not mention them.`
        : '',
      UNTRUSTED_DATA_RULE,
    ]
      .filter(Boolean)
      .join(' ');
    const result = await this.gateway.execute({
      userId,
      workspaceId,
      mode: 'MANUAL',
      category: 'TELEGRAM_POSTING_TEXT',
      operationId: `${new Date().toISOString().slice(0, 10)}:${randomUUID()}`,
      businessObjectId: telegramChannelId,
      aiPosting: {
        channelId: telegramChannelId,
        postingMode: 'TEST',
        dailyBudget: budget?.aiDailyBudget?.toString(),
        monthlyBudget: budget?.aiMonthlyBudget?.toString(),
      },
      instructions,
      input: wrapUntrusted('topic', topic),
    });
    const reply = (result.result as { reply?: unknown } | undefined)?.reply;
    if (result.operation.status !== 'SUCCEEDED' || typeof reply !== 'string')
      throw new BadGatewayException(
        result.operation.errorCategory ?? 'CONTENT_AGENT_DRAFT_FAILED',
      );
    const draft = reply.trim();
    const { check, decision } = await this.checkDraft(
      workspaceId,
      telegramChannelId,
      { text: draft, hasMedia: false },
    );
    return { draft, check, decision };
  }
}
