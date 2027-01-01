import type { AgentRunResult } from '../agents/agent-registry';
import { compared, reportNumber } from '../agents/agent-report-format';

export type FinancePeriod = {
  income: number;
  expenses: number;
  profit: number;
  adRevenue: number;
  adSpend: number | null;
};

export type FinanceSnapshot = {
  currency: string;
  current: FinancePeriod;
  previous: FinancePeriod;
  balance: number;
  /** Invested money not yet returned by profit. */
  remaining: number;
  /** Null when the profit of the period cannot return it. */
  paybackMonths: number | null;
};

/** A smaller change is ordinary noise. */
const NOTABLE = 0.2;
const change = (now: number, before: number) =>
  before > 0 ? now / before - 1 : 0;
const percent = (value: number) => `${Math.round(Math.abs(value) * 100)}%`;

function financeRisks(data: FinanceSnapshot) {
  const { current, previous, balance, currency } = data;
  const income = change(current.income, previous.income);
  const expenses = change(current.expenses, previous.expenses);
  const profit = change(current.profit, previous.profit);
  const adSpend = change(current.adSpend ?? 0, previous.adSpend ?? 0);
  // A share of zero means nothing; null spend is unknown, not zero.
  const newExpenses = previous.expenses === 0 && current.expenses > 0;
  const newAdSpend = previous.adSpend === 0 && (current.adSpend ?? 0) > 0;
  const noNewRevenue = current.adRevenue <= previous.adRevenue;
  return [
    current.profit < 0 &&
      `Убыток за 28 дней: расходы больше дохода на ${reportNumber(-current.profit)} ${currency}`,
    current.profit >= 0 &&
      profit <= -NOTABLE &&
      `Прибыль упала на ${percent(profit)}`,
    income <= -NOTABLE && `Доход упал на ${percent(income)}`,
    expenses >= NOTABLE && `Расходы выросли на ${percent(expenses)}`,
    newExpenses &&
      `Появились расходы: ${reportNumber(current.expenses)} ${currency}, раньше их не было`,
    newAdSpend &&
      noNewRevenue &&
      `Появилась трата на рекламу: ${reportNumber(current.adSpend ?? 0)} ${currency}, а доход от рекламы не вырос`,
    adSpend >= NOTABLE &&
      noNewRevenue &&
      `Трата на рекламу выросла на ${percent(adSpend)}, а доход от рекламы не вырос`,
    balance < current.expenses && 'На счетах меньше, чем расходы за 28 дней',
    data.remaining > 0 &&
      data.paybackMonths === null &&
      'При нынешней прибыли вложения не окупаются',
  ].filter((risk): risk is string => Boolean(risk));
}

function payback({ remaining, paybackMonths, currency }: FinanceSnapshot) {
  if (remaining <= 0) return 'Вложения окупились';
  const left = `До окупаемости осталось ${reportNumber(remaining)} ${currency}`;
  return paybackMonths === null
    ? left
    : `${left}, при нынешнем темпе это ${reportNumber(paybackMonths)} мес.`;
}

const TITLE = 'Финансы за 28 дней';

export function financeUnavailable(): AgentRunResult {
  return {
    title: TITLE,
    quiet: true,
    report: {
      summary: 'Раздел «Финансы» недоступен, поэтому суммы не посчитаны.',
      sections: [],
    },
  };
}

/** Code counts everything: the report needs no model and changes no money. */
export function financeReport(data: FinanceSnapshot): AgentRunResult {
  const { current, previous, currency } = data;
  const moved = [current, previous].some(
    ({ income, expenses }) => income || expenses,
  );
  const risks = financeRisks(data);
  // Money not paid back is a risk even when nothing moved.
  if (!moved && !risks.length)
    return {
      title: TITLE,
      quiet: true,
      report: { summary: 'За 56 дней нет доходов и расходов.', sections: [] },
    };
  const money = (label: string, pick: (period: FinancePeriod) => number) =>
    compared(`${label}, ${currency}`, pick(current), pick(previous));
  // The lead agent reads only the summary, so the conclusion has to fit in it.
  const summary = [
    `Прибыль за 28 дней: ${reportNumber(current.profit)} ${currency} (было ${reportNumber(previous.profit)}).`,
    risks.length
      ? `Рисков: ${risks.length}. ${risks.join('. ')}.`
      : 'Рисков не видно.',
  ].join(' ');
  return {
    title: TITLE,
    report: {
      summary,
      sections: [
        {
          title: 'Деньги',
          items: [
            money('Доход', (period) => period.income),
            money('Доход от рекламы', (period) => period.adRevenue),
            money('Расходы', (period) => period.expenses),
            `На счетах, ${currency}: ${reportNumber(data.balance)}`,
            payback(data),
          ],
        },
        ...(risks.length ? [{ title: 'Риски', items: risks }] : []),
      ],
    },
  };
}
