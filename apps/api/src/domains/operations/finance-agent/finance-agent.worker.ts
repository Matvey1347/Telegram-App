import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import type { AgentRunContext, AgentWorker } from '../agents/agent-registry';
import { dashboardWallClock } from '../dashboard/dashboard-ad-sale-recognition';
import { DashboardService } from '../dashboard/dashboard.service';
import {
  type FinancePeriod,
  financeReport,
  financeUnavailable,
} from './finance-agent-report';

const DAY = 86_400_000;
const PERIOD = 28;

/** Reads the same money summary the dashboard shows. It has nothing to write. */
@Injectable()
export class FinanceAgentWorker implements AgentWorker {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly prisma: PrismaService,
  ) {}

  subjects() {
    return Promise.resolve([{ key: '', title: 'Весь сервис' }]);
  }

  async run({ workspaceId, userId, now }: AgentRunContext) {
    const { timezone } = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: { timezone: true },
    });
    // Days are the workspace's calendar days, as on the dashboard.
    const today = dashboardWallClock(now, timezone).getTime();
    const day = (ago: number) =>
      new Date(today - ago * DAY).toISOString().slice(0, 10);
    const [current, previous] = await Promise.all(
      [0, PERIOD].map((shift) =>
        this.dashboard.summary(userId, {
          dateFrom: day(shift + PERIOD),
          dateTo: day(shift + 1),
        }),
      ),
    );
    // Hidden money is deleted from the summary; zeros would be a false report.
    if (current.incomeForPeriod === undefined) return financeUnavailable();
    const period = (summary: typeof current): FinancePeriod => ({
      income: summary.incomeForPeriod ?? 0,
      expenses: summary.expensesForPeriod ?? 0,
      profit: summary.profitForPeriod ?? 0,
      adRevenue: summary.advertisingRevenueForPeriod ?? 0,
      adSpend: summary.adSpendForPeriod ?? null,
    });
    return financeReport({
      currency: current.primaryCurrency ?? '',
      current: period(current),
      previous: period(previous),
      balance: current.totalBalancePrimary ?? 0,
      remaining: current.remainingToBreakEven ?? 0,
      paybackMonths: current.projectedPaybackMonths ?? null,
    });
  }
}
