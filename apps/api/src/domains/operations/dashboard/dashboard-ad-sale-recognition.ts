import type { Prisma } from '@prisma/client';
import { dashboardValuationKey } from './dashboard-transaction-valuation';
import {
  adSaleRecognitionWhere,
  splitAdSaleReceipt,
} from '../../telegram/telegram-ad-sales/domain/ad-sale-revenue-recognition';
import { zonedDateTimeToUtc } from '../../telegram/telegram-ad-sales/domain/timezone';
import {
  isDashboardAdvertisingRevenueTransaction,
  isDashboardBalanceAdjustmentTransaction,
  isDashboardInvestmentTransaction,
  isDashboardRevenueTransaction,
} from './dashboard-financial-metrics';

type DashboardReceipt = Parameters<
  typeof isDashboardAdvertisingRevenueTransaction
>[0] & {
  id: string;
  workspaceId: string;
  accountId: string;
  date: Date;
  currency: string;
  telegramChannelId: string | null;
  telegramAdSalePayment?: Parameters<
    typeof splitAdSaleReceipt
  >[0]['telegramAdSalePayment'];
  telegramAdSalePaymentReversal?: { id: string } | null;
};

/** Date inputs are calendar dates. Translate boundaries to workspace instants;
 * next midnight is resolved independently, including 23/25-hour DST days. */
export function dashboardRecognitionRange(
  from: Date,
  to: Date,
  timezone = 'UTC',
) {
  const startKey = from.toISOString().slice(0, 10);
  const endKey = to.toISOString().slice(0, 10);
  const nextDay = new Date(Date.parse(endKey) + 86_400_000)
    .toISOString()
    .slice(0, 10);
  const end = to.toISOString();
  const endInstant =
    end.slice(11) === '23:59:59.999Z'
      ? new Date(+zonedDateTimeToUtc(nextDay, '00:00', timezone) - 1)
      : new Date(
          +zonedDateTimeToUtc(endKey, end.slice(11, 16), timezone) +
            to.getUTCSeconds() * 1000 +
            to.getUTCMilliseconds(),
        );
  return {
    gte: zonedDateTimeToUtc(startKey, '00:00', timezone),
    lte: endInstant,
  };
}

export function dashboardRecognitionPeriodWhere(
  workspaceId: string,
  period: { gte: Date; lte: Date },
): Prisma.TransactionWhereInput {
  return {
    workspaceId,
    deletedAt: null,
    OR: [
      { date: period },
      { telegramAdSalePayment: adSaleRecognitionWhere(period) },
    ],
  };
}

export function dashboardRecognitionRows<T extends DashboardReceipt>(
  transactions: T[],
  workspaceId: string,
  period: { gte: Date; lte: Date },
  includeLinkedChannelAttribution = true,
) {
  const income: T[] = [];
  const expenses: T[] = [];
  const other: T[] = [];
  const breakdown = {
    confirmed: 0,
    scheduled: 0,
    unallocatedCash: 0,
    ambiguousCash: 0,
  };
  const cashFlow = { income: 0, expenses: 0, net: 0, advertising: 0 };
  const inPeriod = (date: Date) => date >= period.gte && date <= period.lte;
  for (const row of transactions) {
    const cashInPeriod = inPeriod(row.date);
    const amount = Number(row.amountInPrimaryCurrency);
    if (
      cashInPeriod &&
      (row.telegramAdSalePayment ||
        row.telegramAdSalePaymentReversal ||
        (!isDashboardInvestmentTransaction(row) &&
          !isDashboardBalanceAdjustmentTransaction(row)))
    ) {
      if (row.type === 'income') {
        cashFlow.income += amount;
        // Advertising cash is a subset of income: same cash definition, ad rows only.
        if (isDashboardAdvertisingRevenueTransaction(row, workspaceId))
          cashFlow.advertising += amount;
      } else if (row.type === 'expense') cashFlow.expenses += amount;
    }
    if (row.telegramAdSalePayment) {
      const recognition = splitAdSaleReceipt(row, workspaceId);
      if (cashInPeriod) {
        breakdown.unallocatedCash += recognition.unallocatedCash;
        breakdown.ambiguousCash += recognition.ambiguousCash;
      }
      if (cashInPeriod && recognition.externalAmount > 0) {
        breakdown.confirmed += recognition.externalCash;
        income.push({
          ...row,
          telegramChannelId: null,
          telegramChannel: null,
          amount: recognition.externalAmount,
          amountInPrimaryCurrency: recognition.externalCash,
          recognitionStatus: 'confirmed',
        });
      }
      for (const slice of recognition.slices) {
        if (!inPeriod(slice.date)) continue;
        breakdown[slice.confirmed ? 'confirmed' : 'scheduled'] +=
          slice.amountInPrimaryCurrency;
        income.push({
          ...row,
          date: slice.date,
          amount: slice.amount,
          amountInPrimaryCurrency: slice.amountInPrimaryCurrency,
          telegramChannelId: includeLinkedChannelAttribution
            ? slice.channelId
            : row.telegramChannelId === slice.channelId
              ? row.telegramChannelId
              : null,
          telegramChannel:
            row.telegramChannel?.id === slice.channelId
              ? row.telegramChannel
              : null,
          recognitionStatus: slice.confirmed ? 'confirmed' : 'scheduled',
        });
      }
      continue;
    }
    // Voided receipts and their reversal only affect the cash ledger.
    if (row.telegramAdSalePaymentReversal || !cashInPeriod) continue;
    if (isDashboardRevenueTransaction(row)) {
      income.push(row);
      if (isDashboardAdvertisingRevenueTransaction(row, workspaceId))
        breakdown.confirmed += amount;
    } else if (
      row.type === 'expense' &&
      !isDashboardInvestmentTransaction(row) &&
      !isDashboardBalanceAdjustmentTransaction(row)
    ) {
      expenses.push(row);
    } else other.push(row);
  }
  cashFlow.net = cashFlow.income - cashFlow.expenses;
  return { income, expenses, other, breakdown, cashFlow };
}

export function dashboardCalendarMapper(timezone: string) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return (date: Date) => {
    const parts = formatter.formatToParts(date);
    const get = (type: string) =>
      Number(parts.find((part) => part.type === type)?.value);
    return new Date(Date.UTC(get('year'), get('month') - 1, get('day')));
  };
}

export function dashboardDateForCalendar(date: Date, timezone: string) {
  return dashboardCalendarMapper(timezone)(date);
}

/** Represent workspace wall clock as a UTC-valued calendar marker for range
 * construction; translate it back to an instant only at the query boundary. */
export function dashboardWallClock(now: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (type: string) =>
    Number(parts.find((value) => value.type === type)?.value);
  return new Date(
    Date.UTC(
      part('year'),
      part('month') - 1,
      part('day'),
      part('hour'),
      part('minute'),
      part('second'),
      now.getUTCMilliseconds(),
    ),
  );
}

/** All-time recognition and valued receipt cache used by period reporting. */
export function summarizeRecognizedReceipts(
  receipts: Array<
    Parameters<typeof splitAdSaleReceipt>[0] & {
      id: string;
      telegramChannelId?: string | null;
    }
  >,
  workspaceId: string,
  from: Date,
  revenueByChannel: Map<string, number>,
  through: Date,
  includeLinkedChannelAttribution = true,
  periodReceiptIds?: ReadonlySet<string>,
) {
  let total = 0;
  let beforePeriod = 0;
  const valuations = new Map<string, number>();
  for (const receipt of receipts) {
    if (!periodReceiptIds || periodReceiptIds.has(receipt.id))
      valuations.set(
        dashboardValuationKey(receipt),
        Number(receipt.amountInPrimaryCurrency),
      );
    const recognition = splitAdSaleReceipt(receipt, workspaceId);
    if (receipt.date < from) beforePeriod += recognition.externalCash;
    if (receipt.date <= through) total += recognition.externalCash;
    for (const slice of recognition.slices) {
      if (slice.date < from) beforePeriod += slice.amountInPrimaryCurrency;
      if (slice.date > through) continue;
      total += slice.amountInPrimaryCurrency;
      if (
        includeLinkedChannelAttribution ||
        receipt.telegramChannelId === slice.channelId
      )
        revenueByChannel.set(
          slice.channelId,
          (revenueByChannel.get(slice.channelId) ?? 0) +
            slice.amountInPrimaryCurrency,
        );
    }
  }
  return { total, beforePeriod, valuations };
}
