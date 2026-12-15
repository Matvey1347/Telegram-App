import { Prisma } from '@prisma/client';
import type {
  DashboardAdvertisingRevenue,
  DashboardHeadlineMoney,
  DisplayMoney,
} from '@telegram-system/shared';
import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { sumDisplayMoney } from '../../../common/value-dated-money';

type Headline = DashboardAdvertisingRevenue & {
  primaryCurrency: string;
  secondaryCurrency: string;
  revenuePerActiveSubscriber?: number | null;
  incomeBreakdownForPeriod?: { channels: number };
  expensesBreakdownForPeriod?: { channels: number; other: number };
  investmentBreakdownForPeriod?: {
    origin: string;
    movements: { movementType: string; amountInPrimaryCurrency: number }[];
  }[];
  reinvestedEarningsForPeriod?: number;
  accountBalances?: {
    currency: string;
    balance: number;
    primary: number | null;
    secondary: number | null;
  }[];
};

function display(
  amount: number,
  currency: string,
  target: string,
  rate?: number | null,
): DisplayMoney {
  if (currency === target || amount === 0)
    return { amount: String(amount), currency: target };
  return rate == null
    ? { amount: String(amount), currency, rateUnavailable: true }
    : {
        amount: new Prisma.Decimal(amount).mul(rate).toString(),
        currency: target,
      };
}

export async function valueDashboardHeadline(
  summary: Headline,
  workspaceId: string,
  target: string,
  conversion: CurrencyConversionService,
): Promise<DashboardHeadlineMoney> {
  let source:
    | ReturnType<CurrencyConversionService['prepareRateSource']>
    | undefined;
  const rateFor = async (currency: string) => {
    if (currency === target) return 1;
    return (
      await (source ??= conversion.prepareRateSource(workspaceId, undefined, {
        refreshMissing: false,
      }))
    ).getRate(currency, target);
  };
  const recognition = summary.advertisingRevenueRecognitionForPeriod;
  const flow = summary.cashFlowForPeriod;
  const investments = summary.investmentBreakdownForPeriod;
  const expenses = summary.expensesBreakdownForPeriod;
  const contributions = investments?.flatMap(({ origin, movements }) =>
    movements
      .filter(({ movementType }) => movementType === 'CONTRIBUTION')
      .map(({ amountInPrimaryCurrency }) => ({
        origin,
        amountInPrimaryCurrency,
      })),
  );
  const capital = (reinvested: boolean) =>
    contributions?.reduce(
      (total, { origin, amountInPrimaryCurrency }) =>
        total +
        ((origin === 'REINVESTMENT') === reinvested
          ? amountInPrimaryCurrency
          : 0),
      0,
    ) ?? 0;
  const hasAggregates =
    summary.revenuePerActiveSubscriber != null ||
    summary.incomeBreakdownForPeriod ||
    summary.advertisingRevenueForPeriod != null ||
    recognition ||
    flow ||
    (investments && expenses);
  const rate = hasAggregates
    ? await rateFor(summary.primaryCurrency)
    : undefined;
  const aggregate = (amount: number) =>
    display(amount, summary.primaryCurrency, target, rate);
  const balances =
    summary.accountBalances &&
    (await Promise.all(
      summary.accountBalances.map(async (account) => {
        if (account.currency === target || account.balance === 0) {
          return display(account.balance, account.currency, target);
        }
        if (
          target === summary.primaryCurrency ||
          target === summary.secondaryCurrency
        ) {
          const known =
            target === summary.primaryCurrency
              ? account.primary
              : account.secondary;
          return known === null
            ? display(account.balance, account.currency, target)
            : display(known, target, target);
        }
        return display(
          account.balance,
          account.currency,
          target,
          await rateFor(account.currency),
        );
      }),
    ));
  return {
    revenuePerActiveSubscriber:
      summary.revenuePerActiveSubscriber == null
        ? undefined
        : aggregate(summary.revenuePerActiveSubscriber),
    channelRevenue:
      summary.incomeBreakdownForPeriod &&
      aggregate(summary.incomeBreakdownForPeriod.channels),
    advertisingRevenue:
      summary.advertisingRevenueForPeriod == null
        ? undefined
        : aggregate(summary.advertisingRevenueForPeriod),
    advertisingRecognition: recognition && {
      confirmed: aggregate(recognition.confirmed),
      scheduled: aggregate(recognition.scheduled),
      unallocatedCash: aggregate(recognition.unallocatedCash),
      ambiguousCash: aggregate(recognition.ambiguousCash),
    },
    cashFlow: flow && {
      income: aggregate(flow.income),
      expenses: aggregate(flow.expenses),
      net: aggregate(flow.net),
    },
    financeMix: investments &&
      expenses && {
        investments: aggregate(capital(false)),
        reinvestments: aggregate(
          summary.reinvestedEarningsForPeriod ?? capital(true),
        ),
        channelExpenses: aggregate(expenses.channels),
        otherExpenses: aggregate(expenses.other),
      },
    accountBalance:
      balances &&
      sumDisplayMoney(
        balances.length ? balances : [{ amount: '0', currency: target }],
      ),
  };
}
