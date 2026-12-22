import { Injectable } from '@nestjs/common';
import type { AgentReport } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { AgentControlService } from '../agents/agent-control.service';
import type {
  AgentRunContext,
  AgentRunResult,
  AgentWorker,
} from '../agents/agent-registry';
import { type LeadAlarm, leadAlarms } from './lead-agent-alarms';
import { LeadAgentDataService } from './lead-agent-data.service';
import { leadFacts } from './lead-agent-facts';
import { leadPrompt, parseLeadAdvice } from './lead-agent-prompts';
import { earlierIdeas, leadReport } from './lead-agent-report';
import { LEAD_AGENT, type LeadSnapshot } from './lead-agent-snapshot';

const DAY = 86_400_000;
/** The daily check may start a little earlier than the day before. */
const WEEK = 7 * DAY - 6 * 60 * 60_000;
const CONTENT_AGENT = 'content';

/** Looks at the business every day, speaks once a week or when something breaks. */
@Injectable()
export class LeadAgentWorker implements AgentWorker {
  constructor(
    private readonly prisma: PrismaService,
    private readonly data: LeadAgentDataService,
    private readonly control: AgentControlService,
  ) {}

  subjects() {
    return Promise.resolve([{ key: '', title: 'Весь сервис' }]);
  }

  async run(context: AgentRunContext): Promise<AgentRunResult> {
    const { workspaceId, userId, now } = context;
    const [snapshot, reports] = await Promise.all([
      this.data.snapshot(workspaceId, userId, now),
      this.reports(workspaceId, now),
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
      }),
      parse: (value) => parseLeadAdvice(value, facts, shown),
    });
    await context.assertActive();
    return {
      title: weekly ? 'Отчёт за неделю' : 'Тревога',
      report: leadReport({
        kind: weekly ? 'WEEKLY' : 'ALARM',
        alarms: weekly ? alarms : fresh,
        advice,
        facts,
        started: await this.startContentAgent(context, snapshot, fresh),
        dryRun: context.dryRun,
      }),
    };
  }

  /** Full reports of the last weeks, newest first. */
  private async reports(workspaceId: string, now: Date) {
    const runs = await this.prisma.agentRun.findMany({
      where: {
        workspaceId,
        agentKey: LEAD_AGENT,
        dryRun: false,
        status: 'SUCCEEDED',
        createdAt: { gte: new Date(now.getTime() - 35 * DAY) },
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

  /** A fallen channel does not wait for its week: the publication agent looks at it now. */
  private async startContentAgent(
    context: AgentRunContext,
    snapshot: LeadSnapshot,
    alarms: LeadAlarm[],
  ) {
    const { workspaceId, now } = context;
    if (!snapshot.agents.find(({ key }) => key === CONTENT_AGENT)?.enabled)
      return [];
    const started: string[] = [];
    for (const channelId of new Set(alarms.map((alarm) => alarm.channelId))) {
      const channel = snapshot.channels.find(({ id }) => id === channelId);
      if (!channel) continue;
      const recent = await this.prisma.agentRun.count({
        where: {
          workspaceId,
          agentKey: CONTENT_AGENT,
          subjectKey: channel.id,
          dryRun: false,
          createdAt: { gte: new Date(now.getTime() - 3 * DAY) },
        },
      });
      if (recent) continue;
      if (!context.dryRun)
        try {
          await this.control.requestRun(workspaceId, CONTENT_AGENT, {
            subjectKey: channel.id,
            trigger: 'ALARM',
          });
        } catch {
          // Switched off or removed meanwhile: the report itself is still needed.
          continue;
        }
      started.push(`Агент публикаций разберётся с каналом «${channel.title}»`);
    }
    return started;
  }
}
