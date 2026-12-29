import {
  BadGatewayException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import type { AgentMessage } from '@prisma/client';
import type { AgentMessageView, AgentReport } from '@telegram-system/shared';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { AgentControlService } from '../agents/agent-control.service';
import { parseAgentReply } from '../agents/agent-reply';
import { AiGateway } from '../ai/ai-gateway';
import {
  type LeadAnswer,
  leadChatPrompt,
  parseLeadAnswer,
  plainLeadAnswer,
} from './lead-agent-chat-prompt';
import { LeadAgentDataService } from './lead-agent-data.service';
import { leadFacts } from './lead-agent-facts';
import { LeadAgentPlanService } from './lead-agent-plan.service';
import { LEAD_AGENT } from './lead-agent-snapshot';

const OWNER = { canManage: true, isOwner: true };
const HISTORY = 12;

/**
 * The owner talks to the lead agent. Every answer is built on numbers read right
 * now. The model never starts anything: it can only offer a button to the owner.
 */
@Injectable()
export class LeadAgentChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly data: LeadAgentDataService,
    private readonly control: AgentControlService,
    private readonly gateway: AiGateway,
    private readonly plan: LeadAgentPlanService,
  ) {}

  async messages(
    workspaceId: string,
    take = 50,
  ): Promise<{ messages: AgentMessageView[] }> {
    const rows = await this.prisma.agentMessage.findMany({
      where: { workspaceId, agentKey: LEAD_AGENT },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
    });
    return { messages: rows.reverse().map(view) };
  }

  async send(workspaceId: string, userId: string, question: string) {
    const [overview, snapshot, { messages: history }, report, plan] =
      await Promise.all([
        this.control.overview(workspaceId, OWNER),
        this.data.snapshot(workspaceId, userId, new Date()),
        this.messages(workspaceId, HISTORY),
        this.lastReport(workspaceId),
        this.plan.items(workspaceId),
      ]);
    // «Остановить всех» also means that nothing is spent.
    if (overview.stopped) throw new ConflictException('AGENTS_STOPPED');
    const input = {
      facts: leadFacts(snapshot),
      report,
      history,
      question,
      plan,
      agents: overview.agents.map(({ key, name, enabled, subjects }) => ({
        key,
        name,
        enabled,
        subjects,
      })),
    };
    const answer = await this.ask(workspaceId, userId, input);
    const scope = { workspaceId, agentKey: LEAD_AGENT };
    const now = Date.now();
    await this.prisma.agentMessage.createMany({
      data: [
        {
          ...scope,
          author: 'OWNER',
          userId,
          text: question,
          createdAt: new Date(now),
        },
        {
          ...scope,
          author: 'AGENT',
          text: answer.text,
          facts: answer.facts,
          proposal: answer.proposal ?? undefined,
          createdAt: new Date(now + 1),
        },
      ],
    });
    return this.messages(workspaceId);
  }

  private async ask(
    workspaceId: string,
    userId: string,
    input: Parameters<typeof leadChatPrompt>[0],
  ): Promise<LeadAnswer> {
    const prompt = leadChatPrompt(input);
    for (let attempt = 1; ; attempt++) {
      const response = await this.gateway.execute({
        userId,
        workspaceId,
        category: 'AGENT_LEAD',
        operationId: `${new Date().toISOString().slice(0, 10)}:${randomUUID()}`,
        mode: 'MANUAL',
        ...prompt,
        businessObjectId: LEAD_AGENT,
      });
      try {
        if (response.operation.status !== 'SUCCEEDED')
          throw new Error('AGENT_AI_FAILED');
        return parseLeadAnswer(this.reply(response.result, attempt), input);
      } catch (error) {
        if (attempt < 2) continue;
        if (
          error instanceof Error &&
          error.message === 'AGENT_REPLY_NUMBERS_UNKNOWN'
        )
          return {
            text: 'Не могу ответить точно: в данных сервиса нет нужных цифр, а придумывать их не буду. Спросите про деньги, каналы, рекламу, клиентов, расходы на AI или агентов.',
            facts: [],
            proposal: null,
          };
        throw new BadGatewayException('AGENT_AI_FAILED');
      }
    }
  }

  private reply(result: unknown, attempt: number) {
    try {
      return parseAgentReply(result);
    } catch (error) {
      if (attempt < 2) throw error;
      return plainLeadAnswer(result);
    }
  }

  private async lastReport(workspaceId: string) {
    const runs = await this.prisma.agentRun.findMany({
      where: { workspaceId, agentKey: LEAD_AGENT, status: 'SUCCEEDED' },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: { report: true },
    });
    const report = runs
      .map((run) => run.report as AgentReport | null)
      .find((item) => item && item.kind !== 'QUIET');
    if (!report) return '';
    // The numbers after the advice are the same facts, only older.
    return [
      report.summary,
      ...report.sections
        .slice(0, 5)
        .map(({ title, items }) => `${title}: ${items.join(' | ')}`),
    ]
      .join('\n')
      .slice(0, 5000);
  }
}

const view = (row: AgentMessage): AgentMessageView => ({
  id: row.id,
  author: row.author === 'OWNER' ? 'OWNER' : 'AGENT',
  text: row.text,
  facts: Array.isArray(row.facts)
    ? row.facts.filter((item): item is string => typeof item === 'string')
    : [],
  proposal: row.proposal as AgentMessageView['proposal'],
  createdAt: row.createdAt.toISOString(),
});
