import { Injectable } from '@nestjs/common';
import type { AgentRunContext, AgentWorker } from '../agents/agent-registry';
import { DashboardService } from '../dashboard/dashboard.service';
import { type FinancePeriod, financeReport } from './finance-agent-report';

const DAY = 86_400_000;
const PERIOD = 28;

/** Reads the same money summary the dashboard shows. It has nothing to write. */
@Injectable()
export class FinanceAgentWorker implements AgentWorker {
  constructor(private readonly dashboard: DashboardService) {}

  subjects() {
    return Promise.resolve([{ key: '', title: 'Весь сервис' }]);
  }

  async run({ userId, now }: AgentRunContext) {
    const day = (ago: number) =>
      new Date(now.getTime() - ago * DAY).toISOString().slice(0, 10);
    const [current, previous] = await Promise.all(
      [0, PERIOD].map((shift) =>
        this.dashboard.summary(userId, {
          dateFrom: day(shift + PERIOD),
          dateTo: day(shift + 1),
        }),
      ),
    );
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
