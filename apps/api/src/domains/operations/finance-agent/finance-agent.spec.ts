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

  it('stays quiet without any money movement', () => {
    const empty = { income: 0, expenses: 0, profit: 0, adRevenue: 0, adSpend: null };
    expect(financeReport(snapshot({ current: empty, previous: empty })).quiet).toBe(true);
  });
});

describe('FinanceAgentWorker', () => {
  it('reads two 28-day periods as the owner, without a model call', async () => {
    const summary = jest.fn().mockResolvedValue({
      primaryCurrency: 'USD',
      totalBalancePrimary: 10,
      incomeForPeriod: 5,
      expensesForPeriod: 1,
      profitForPeriod: 4,
      advertisingRevenueForPeriod: 0,
      remainingToBreakEven: 8,
      projectedPaybackMonths: 2,
    });
    const ask = jest.fn();
    const worker = new FinanceAgentWorker({ summary } as unknown as DashboardService);
    const result = await worker.run({
      userId: 'owner',
      now: new Date('2027-03-01T12:00:00Z'),
      ask,
    } as unknown as AgentRunContext);
    expect(summary.mock.calls).toEqual([
      ['owner', { dateFrom: '2027-02-01', dateTo: '2027-02-28' }],
      ['owner', { dateFrom: '2027-01-04', dateTo: '2027-01-31' }],
    ]);
    expect(ask).not.toHaveBeenCalled();
    expect(result.report.sections[0].items).toContain(
      'До окупаемости осталось 8 USD, при нынешнем темпе это 2 мес.',
    );
  });
});
