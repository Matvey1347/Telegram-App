import type { PrismaService } from '../../../prisma/prisma.service';
import type { DashboardService } from '../dashboard/dashboard.service';
import type { AgentRunContext } from '../agents/agent-registry';
import { type FinanceSnapshot, financeReport } from './finance-agent-report';
import { FinanceAgentWorker } from './finance-agent.worker';

const period = { income: 1000, expenses: 600, profit: 400, adRevenue: 800, adSpend: 100 };
const snapshot = (change: Partial<FinanceSnapshot> = {}): FinanceSnapshot => ({
  currency: 'USD',
  current: period,
  previous: period,
  balance: 5000,
  remaining: 0,
  paybackMonths: 0,
  ...change,
});
const risks = (data: FinanceSnapshot) =>
  financeReport(data).report.sections.find(({ title }) => title === 'Риски')?.items ?? [];

describe('financeReport', () => {
  it('reports no risks when money is steady and paid back', () => {
    const { report, quiet } = financeReport(snapshot());
    expect(quiet).toBeFalsy();
    expect(risks(snapshot())).toEqual([]);
    expect(report.summary).toBe('Прибыль за 28 дней: 400 USD (было 400). Рисков не видно.');
  });

  it('names a loss, falling income, growing costs and a thin balance', () => {
    const data = snapshot({
      current: { income: 500, expenses: 900, profit: -400, adRevenue: 300, adSpend: 300 },
      balance: 100,
      remaining: 2000,
      paybackMonths: null,
    });
    expect(risks(data)).toEqual([
      'Убыток за 28 дней: расходы больше дохода на 400 USD',
      'Доход упал на 50%',
      'Расходы выросли на 50%',
      'Трата на рекламу выросла на 200%, а доход от рекламы не вырос',
      'На счетах меньше, чем расходы за 28 дней',
      'При нынешней прибыли вложения не окупаются',
    ]);
    expect(financeReport(data).report.summary).toContain('Рисков: 6');
  });

  it('warns about a profit drop that is not yet a loss', () => {
    expect(risks(snapshot({ current: { ...period, profit: 300 } }))).toEqual([
      'Прибыль упала на 25%',
    ]);
  });

  it('flags expenses and ad spend that appear after a zero period', () => {
    const before = { ...period, expenses: 0, adSpend: 0, profit: 1000 };
    const now = { ...period, expenses: 600, adSpend: 100, profit: 1000 };
    expect(risks(snapshot({ current: now, previous: before }))).toEqual([
      'Появились расходы: 600 USD, раньше их не было',
      'Появилась трата на рекламу: 100 USD, а доход от рекламы не вырос',
    ]);
  });

  it('does not call unknown ad spend a new one', () => {
    const previous = { ...period, adSpend: null };
    expect(risks(snapshot({ previous }))).toEqual([]);
  });

  it('reports money that is not paid back even without operations', () => {
    const empty = { income: 0, expenses: 0, profit: 0, adRevenue: 0, adSpend: 0 };
    const data = snapshot({
      current: empty,
      previous: empty,
      remaining: 2000,
      paybackMonths: null,
    });
    expect(financeReport(data).quiet).toBeFalsy();
    expect(risks(data)).toEqual([
      'При нынешней прибыли вложения не окупаются',
    ]);
  });

  it('stays quiet without any money movement', () => {
    const empty = { income: 0, expenses: 0, profit: 0, adRevenue: 0, adSpend: null };
    expect(financeReport(snapshot({ current: empty, previous: empty })).quiet).toBe(true);
  });
});

describe('FinanceAgentWorker', () => {
  const money = {
    primaryCurrency: 'USD',
    totalBalancePrimary: 10,
    incomeForPeriod: 5,
    expensesForPeriod: 1,
    profitForPeriod: 4,
    advertisingRevenueForPeriod: 0,
    remainingToBreakEven: 8,
    projectedPaybackMonths: 2,
  };
  const run = async (answer: object, timezone: string, now: string) => {
    const summary = jest.fn().mockResolvedValue(answer);
    const ask = jest.fn();
    const prisma = {
      workspace: { findUniqueOrThrow: jest.fn().mockResolvedValue({ timezone }) },
    };
    const worker = new FinanceAgentWorker(
      { summary } as unknown as DashboardService,
      prisma as unknown as PrismaService,
    );
    const result = await worker.run({
      workspaceId: 'workspace',
      userId: 'owner',
      now: new Date(now),
      ask,
    } as unknown as AgentRunContext);
    expect(ask).not.toHaveBeenCalled();
    return { result, periods: summary.mock.calls };
  };

  it('reads two 28-day periods as the owner, without a model call', async () => {
    const { result, periods } = await run(money, 'UTC', '2027-03-01T12:00:00Z');
    expect(periods).toEqual([
      ['owner', { dateFrom: '2027-02-01', dateTo: '2027-02-28' }],
      ['owner', { dateFrom: '2027-01-04', dateTo: '2027-01-31' }],
    ]);
    expect(result.report.sections[0].items).toContain(
      'До окупаемости осталось 8 USD, при нынешнем темпе это 2 мес.',
    );
  });

  it.each([
    ['Pacific/Auckland', '2027-02-28T12:00:00Z', '2027-02-01', '2027-02-28'],
    ['America/New_York', '2027-03-01T02:00:00Z', '2027-01-31', '2027-02-27'],
  ])('takes days from the %s calendar, not UTC', async (zone, now, from, to) => {
    const { periods } = await run(money, zone, now);
    expect(periods[0][1]).toEqual({ dateFrom: from, dateTo: to });
  });

  it('says that hidden finance is unavailable instead of reporting zeros', async () => {
    // The dashboard deletes the money fields when Finance cannot be read.
    const { result } = await run({}, 'UTC', '2027-03-01T12:00:00Z');
    expect(result).toEqual({
      title: 'Финансы за 28 дней',
      quiet: true,
      report: {
        summary: 'Раздел «Финансы» недоступен, поэтому суммы не посчитаны.',
        sections: [],
      },
    });
  });
});
