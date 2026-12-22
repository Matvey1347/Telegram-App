import { Injectable } from '@nestjs/common';
import type { AgentReport } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { ContentAgentDataService } from '../../telegram/telegram-content-agent/content-agent-data.service';
import { AgentRegistry } from '../agents/agent-registry';
import { DashboardInsightsReadService } from '../dashboard/dashboard-insights-read.service';
import { DashboardService } from '../dashboard/dashboard.service';
import {
  type AudienceChange,
  LEAD_AGENT,
  type LeadSnapshot,
  type MoneyPeriod,
} from './lead-agent-snapshot';

const DAY = 86_400_000;
export const LEAD_PERIOD_DAYS = 28;
const day = (date: Date) => date.toISOString().slice(0, 10);

/** One look at the whole workspace. Reads only, from the same services the pages use. */
@Injectable()
export class LeadAgentDataService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dashboard: DashboardService,
    private readonly insights: DashboardInsightsReadService,
    private readonly content: ContentAgentDataService,
    private readonly registry: AgentRegistry,
  ) {}

  /** The user is the workspace owner, so the dashboard opens all of its parts. */
  async snapshot(
    workspaceId: string,
    userId: string,
    now: Date,
  ): Promise<LeadSnapshot> {
    const ago = (days: number) => new Date(now.getTime() - days * DAY);
    const period = LEAD_PERIOD_DAYS;
    const [current, previous, channels, clients, ai, agents, theories] =
      await Promise.all([
        this.money(userId, ago(period), ago(1)),
        this.money(userId, ago(2 * period), ago(period + 1)),
        this.channels(workspaceId, now),
        this.clients(workspaceId, now),
        this.ai(workspaceId, now),
        this.agents(workspaceId, ago(period)),
        this.theories(workspaceId),
      ]);
    return {
      now,
      currency: current.currency,
      money: {
        current: current.money,
        previous: previous.money,
        balance: current.balance,
      },
      channels,
      clients,
      ai,
      agents,
      theories,
    };
  }

  private async money(userId: string, from: Date, to: Date) {
    const summary = await this.dashboard.summary(userId, {
      dateFrom: day(from),
      dateTo: day(to),
    });
    const number = (value: unknown) =>
      typeof value === 'number' && Number.isFinite(value) ? value : null;
    const money: MoneyPeriod = {
      income: number(summary.incomeForPeriod) ?? 0,
      expenses: number(summary.expensesForPeriod) ?? 0,
      profit: number(summary.profitForPeriod) ?? 0,
      adRevenue: number(summary.advertisingRevenueForPeriod) ?? 0,
      adSpend: number(summary.adSpendForPeriod),
      sales: number(summary.salesMix?.total),
      traffic: (summary.trafficSources ?? []).map((source) => ({
        kind: source.kind,
        requests: source.requests,
        joined: source.joined,
        costPerRequest: source.costPerRequest,
      })),
      revenueByChannel: Object.fromEntries(
        (summary.channelBreakEven ?? []).map(({ id, adRevenue }) => [
          id,
          adRevenue,
        ]),
      ),
    };
    return {
      money,
      currency: summary.primaryCurrency ?? '',
      balance: number(summary.totalBalancePrimary) ?? 0,
    };
  }

  private async channels(workspaceId: string, now: Date) {
    const change = async (from: number, to: number) => {
      const rows = await this.insights.subscriberChangeForPeriod(
        workspaceId,
        new Date(now.getTime() - from * DAY),
        new Date(now.getTime() - to * DAY),
      );
      // A channel connected in the middle of the period has no fair start.
      return new Map<string, AudienceChange>(
        rows
          .filter(({ partial }) => !partial)
          .map(({ telegramChannelId, opening, closing }) => [
            telegramChannelId,
            { opening, closing },
          ]),
      );
    };
    const [trends, month, previousMonth, week] = await Promise.all([
      this.content.trends(workspaceId, now),
      change(LEAD_PERIOD_DAYS, 0),
      change(2 * LEAD_PERIOD_DAYS, LEAD_PERIOD_DAYS),
      change(7, 0),
    ]);
    return trends.map((trend) => ({
      ...trend,
      month: month.get(trend.id) ?? null,
      previousMonth: previousMonth.get(trend.id) ?? null,
      week: week.get(trend.id) ?? null,
    }));
  }

  private async clients(
    workspaceId: string,
    now: Date,
  ): Promise<LeadSnapshot['clients']> {
    const ago = (days: number) => new Date(now.getTime() - days * DAY);
    const contacts = (gte: Date, lt: Date) =>
      this.prisma.telegramAdvertiser.count({
        where: { workspaceId, createdAt: { gte, lt } },
      });
    const [
      waiting,
      newContacts,
      previousNewContacts,
      overdueTasks,
      plannedPlacements,
    ] = await Promise.all([
      this.prisma.telegramCrmConversation.count({
        where: {
          workspaceId,
          state: 'ACTIVE',
          ignoreInUnread: false,
          contact: { is: { archivedAt: null } },
          AND: [
            {
              OR: [
                { manualSalesStatus: null },
                { manualSalesStatus: { notIn: ['CLOSED', 'DO_NOT_CONTACT'] } },
              ],
            },
            {
              OR: [
                { lastOutboundAt: null },
                {
                  lastInboundAt: {
                    gt: this.prisma.telegramCrmConversation.fields
                      .lastOutboundAt,
                  },
                },
              ],
            },
          ],
          lastInboundAt: { gte: ago(LEAD_PERIOD_DAYS), lt: ago(1) },
        },
      }),
      contacts(ago(LEAD_PERIOD_DAYS), now),
      contacts(ago(2 * LEAD_PERIOD_DAYS), ago(LEAD_PERIOD_DAYS)),
      this.prisma.telegramAdvertiserTask.count({
        where: {
          workspaceId,
          status: { in: ['OPEN', 'IN_PROGRESS'] },
          dueAt: { lt: now },
        },
      }),
      this.prisma.telegramAdSalePlacement.count({
        where: {
          workspaceId,
          scheduledAt: { gte: now, lt: ago(-14) },
          status: { in: ['RESERVED', 'SCHEDULED'] },
        },
      }),
    ]);
    return {
      waiting,
      newContacts,
      previousNewContacts,
      overdueTasks,
      plannedPlacements,
    };
  }

  private async ai(
    workspaceId: string,
    now: Date,
  ): Promise<LeadSnapshot['ai']> {
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth()));
    const previous = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1),
    );
    const [rows, before, config] = await Promise.all([
      this.prisma.aiUsageDaily.groupBy({
        by: ['category'],
        where: { workspaceId, day: { gte: month } },
        _sum: { knownCost: true },
      }),
      this.prisma.aiUsageDaily.aggregate({
        where: { workspaceId, day: { gte: previous, lt: month } },
        _sum: { knownCost: true },
      }),
      this.prisma.aiWorkspaceConfig.findUnique({
        where: { workspaceId },
        select: { monthlyBudget: true },
      }),
    ]);
    const costs = rows
      .map((row) => ({
        category: row.category,
        cost: Number(row._sum.knownCost ?? 0),
      }))
      .sort((a, b) => b.cost - a.cost);
    return {
      month: day(month).slice(0, 7),
      spent: costs.reduce((sum, { cost }) => sum + cost, 0),
      previousSpent: Number(before._sum.knownCost ?? 0),
      budget: config?.monthlyBudget ? Number(config.monthlyBudget) : null,
      top: costs.slice(0, 4),
    };
  }

  private async agents(
    workspaceId: string,
    since: Date,
  ): Promise<LeadSnapshot['agents']> {
    const others = this.registry.all().filter(({ key }) => key !== LEAD_AGENT);
    const [states, changes] = await Promise.all([
      this.prisma.agentState.findMany({ where: { workspaceId } }),
      this.prisma.agentChange.groupBy({
        by: ['agentKey', 'status'],
        where: { workspaceId, createdAt: { gte: since } },
        _count: { _all: true },
      }),
    ]);
    return Promise.all(
      others.map(async ({ key, name }) => {
        const last = await this.prisma.agentRun.findFirst({
          where: {
            workspaceId,
            agentKey: key,
            dryRun: false,
            completedAt: { not: null },
          },
          orderBy: { completedAt: 'desc' },
        });
        const count = (status: string) =>
          changes.find((row) => row.agentKey === key && row.status === status)
            ?._count._all ?? 0;
        return {
          key,
          name,
          enabled:
            states.find(({ agentKey }) => agentKey === key)?.enabled ?? false,
          lastRun: last
            ? {
                status: last.status,
                at: last.completedAt!,
                summary: `${last.title}: ${(last.report as AgentReport | null)?.summary ?? 'без отчёта'}`,
              }
            : null,
          failed: last?.status === 'FAILED',
          testing: count('TESTING'),
          kept: count('KEPT'),
          reverted: count('REVERTED'),
        };
      }),
    );
  }

  private async theories(workspaceId: string) {
    const [tests, hypotheses] = await Promise.all([
      this.prisma.dashboardTheoryTest.findMany({
        where: { workspaceId, endedOn: null },
        orderBy: { startedOn: 'desc' },
        take: 10,
      }),
      this.prisma.adHypothesis.findMany({
        where: { workspaceId, status: 'testing' },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);
    return [
      ...tests.map(({ title, startedOn }) => ({
        title,
        since: day(startedOn),
      })),
      ...hypotheses.map(({ name, createdAt }) => ({
        title: name,
        since: day(createdAt),
      })),
    ];
  }
}
