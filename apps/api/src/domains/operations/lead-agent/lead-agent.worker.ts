import { Injectable } from '@nestjs/common';
import type { AgentReport } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import type {
  AgentRunContext,
  AgentRunResult,
  AgentWorker,
} from '../agents/agent-registry';
import { DECISION_MEMORY_MS } from '../agents/agent-plan.service';
import { type LeadAlarm, leadAlarms } from './lead-agent-alarms';
import { LeadAgentDataService } from './lead-agent-data.service';
import { leadFacts } from './lead-agent-facts';
import {
  offerText,
  planDrafts,
  planLines,
  type PlanOffer,
} from './lead-agent-plan';
import { LeadAgentPlanService } from './lead-agent-plan.service';
import { leadPrompt, parseLeadAdvice } from './lead-agent-prompts';
import { earlierIdeas, leadReport } from './lead-agent-report';
import { LEAD_AGENT, type LeadSnapshot } from './lead-agent-snapshot';

const DAY = 86_400_000;
/** The daily check may start a little earlier than the day before. */
const WEEK = 7 * DAY - 6 * 60 * 60_000;
/** A persistent trouble is told about every week; a longer silence means it had ended. */
const GAP = 14 * DAY;
const CONTENT_AGENT = 'content';

/** Looks at the business every day, speaks once a week or when something breaks. */
@Injectable()
export class LeadAgentWorker implements AgentWorker {
  constructor(
    private readonly prisma: PrismaService,
    private readonly data: LeadAgentDataService,
    private readonly plan: LeadAgentPlanService,
  ) {}

  subjects() {
    return Promise.resolve([{ key: '', title: 'Весь сервис' }]);
  }

  async run(context: AgentRunContext): Promise<AgentRunResult> {
    const { workspaceId, userId, now } = context;
    const [snapshot, reports, plan] = await Promise.all([
      this.data.snapshot(workspaceId, userId, now),
      this.reports(workspaceId, now),
      this.plan.items(workspaceId),
    ]);
    const alarms = leadAlarms(snapshot);
    const told = new Set(
      reports
        .filter(({ at }) => now.getTime() - at.getTime() < WEEK)
        .flatMap(({ report }) => report.signals ?? []),
    );
    const fresh = alarms.filter(({ key }) => !told.has(key));
    const weekly =
      context.trigger === 'MANUAL' ||
      !reports.some(
        ({ report, at }) =>
          report.kind === 'WEEKLY' && now.getTime() - at.getTime() < WEEK,
      );
    if (!weekly && !fresh.length)
      return {
        title: 'Ежедневная проверка',
        quiet: true,
        report: {
          kind: 'QUIET',
          summary: alarms.length
            ? 'Новых тревог нет, о прежних уже писал.'
            : 'Тревог нет.',
          sections: alarms.length
            ? [
                {
                  title: 'Прежние тревоги',
                  items: alarms.map(({ text }) => text),
                },
              ]
            : [],
        },
      };
    const facts = leadFacts(snapshot);
    const shown = weekly ? alarms : fresh;
    const advice = await context.ask({
      ...leadPrompt({
        facts,
        alarms: shown,
        earlier: earlierIdeas(reports.slice(0, 4).map(({ report }) => report)),
        plan: planLines(plan),
      }),
      parse: (value) => parseLeadAdvice(value, facts, shown),
    });
    await context.assertActive();
    // A weekly plan replaces unanswered offers, so it repeats those still needed.
    const waiting = weekly
      ? []
      : plan.flatMap(({ status, command }) =>
          status === 'PROPOSED' && command ? [command.subjectKey] : [],
        );
    const offers = (await this.offers(context, snapshot, alarms)).filter(
      ({ command, alarms: reasons }) =>
        reasons.some((alarm) => shown.includes(alarm)) &&
        !waiting.includes(command.subjectKey) &&
        !reasons.every(({ key }) =>
          plan.some(
            (item) =>
              item.status === 'REJECTED' &&
              // The owner said no to this very trouble, and it has not ended since.
              item.command?.signals?.includes(key) &&
              troubleSince(key, reports, now) <=
                Date.parse(item.decidedAt ?? ''),
          ),
        ),
    );
    const result = {
      title: weekly ? 'Отчёт за неделю' : 'Тревога',
      report: leadReport({
        kind: weekly ? 'WEEKLY' : 'ALARM',
        alarms: shown,
        advice,
        facts,
        offers: offers.map(offerText),
      }),
    };
    if (!context.dryRun)
      await this.prisma.$transaction(async (tx) => {
        await context.assertActive(tx);
        const drafts = planDrafts(advice, offers);
        await this.plan.propose(tx, workspaceId, drafts, weekly);
        await context.complete(tx, result);
      });
    return result;
  }

  /** Full reports of the last quarter, newest first. */
  private async reports(workspaceId: string, now: Date) {
    const runs = await this.prisma.agentRun.findMany({
      where: {
        workspaceId,
        agentKey: LEAD_AGENT,
        dryRun: false,
        status: 'SUCCEEDED',
        createdAt: { gte: new Date(now.getTime() - DECISION_MEMORY_MS) },
      },
      orderBy: { createdAt: 'desc' },
      select: { report: true, createdAt: true },
    });
    return runs.flatMap(({ report, createdAt }) =>
      report && (report as AgentReport).kind !== 'QUIET'
        ? [{ report: report as AgentReport, at: createdAt }]
        : [],
    );
  }

  /** A fallen channel should not wait for its week, but only the owner sends the agent there. */
  private async offers(
    { workspaceId, now }: AgentRunContext,
    snapshot: LeadSnapshot,
    alarms: LeadAlarm[],
  ): Promise<PlanOffer[]> {
    const agent = snapshot.agents.find(({ key }) => key === CONTENT_AGENT);
    if (!agent?.enabled) return [];
    const fallen = snapshot.channels
      .map(({ id, title }) => ({
        id,
        title,
        alarms: alarms.filter(({ channelId }) => channelId === id),
      }))
      .filter((channel) => channel.alarms.length);
    if (!fallen.length) return [];
    const recent = await this.prisma.agentRun.findMany({
      where: {
        workspaceId,
        agentKey: CONTENT_AGENT,
        subjectKey: { in: fallen.map(({ id }) => id) },
        dryRun: false,
        createdAt: { gte: new Date(now.getTime() - 3 * DAY) },
      },
      select: { subjectKey: true },
    });
    return fallen
      .filter(({ id }) => !recent.some(({ subjectKey }) => subjectKey === id))
      .map((channel) => ({
        alarms: channel.alarms,
        command: {
          type: 'RUN',
          agentKey: agent.key,
          agentName: agent.name,
          subjectKey: channel.id,
          subjectTitle: channel.title,
          signals: channel.alarms.map(({ key }) => key),
        },
      }));
  }
}

/** When a trouble that is still there was first told about; now for a new one. */
function troubleSince(
  key: string,
  reports: { report: AgentReport; at: Date }[],
  now: Date,
) {
  let since = now.getTime();
  for (const { report, at } of reports) {
    if (since - at.getTime() > GAP) break;
    if (report.signals?.includes(key)) since = at.getTime();
  }
  return since;
}
