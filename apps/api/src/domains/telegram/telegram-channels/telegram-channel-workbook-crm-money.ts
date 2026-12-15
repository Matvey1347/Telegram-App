import { Prisma } from '@prisma/client';
import type { DisplayMoney } from '@telegram-system/shared';
import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { sumDisplayMoney } from '../../../common/value-dated-money';
import type { TelegramChannelWorkbookDataService } from './telegram-channel-workbook-data.service';
import { valueWorkbookRows } from './telegram-channel-workbook-money';

type Sales = Awaited<ReturnType<TelegramChannelWorkbookDataService['load']>>['adSales'];

export async function valueWorkbookCrm(
  conversion: CurrencyConversionService,
  workspaceId: string,
  primaryCurrency: string,
  currency: string,
  sales: Sales,
) {
  const rows = sales.flatMap((sale) => [
    ...sale.placements.map((row) => ({
      id: `placement:${row.id}`, date: sale.createdAt, amount: row.agreedPrice, currency: row.currency,
    })),
    ...sale.payments.flatMap((payment) => [
      { id: `payment:${payment.id}`, date: payment.paidAt, amount: payment.amount, currency: payment.currency },
      ...payment.allocations.map((row) => ({
        id: `allocation:${row.id}`, date: payment.paidAt, amount: row.amount, currency: row.currency,
      })),
    ]),
  ]);
  const advertisers = new Map(sales.flatMap(({ advertiser }) => advertiser ? [[advertiser.id, advertiser] as const] : []));
  const [values, rate] = await Promise.all([
    valueWorkbookRows(conversion, workspaceId, currency, rows, (row) => row.date, ['amount']),
    primaryCurrency !== currency && [...advertisers.values()].some((row) => !row.totalRevenueInPrimaryCurrency.isZero())
      ? conversion.prepareRateSource(workspaceId, undefined, { refreshMissing: false })
          .then((source) => source.getRate(primaryCurrency, currency))
      : 1,
  ]);
  const amounts = new Map(values.map((row) => [row.id, row]));
  const totals = new Map([...advertisers.values()].map(({ id, totalRevenueInPrimaryCurrency: original }) => {
    const unavailable = rate == null && !original.isZero();
    return [id, {
      amount: original.mul(rate ?? 1),
      currency: unavailable ? primaryCurrency : currency,
      rateNote: unavailable ? 'Exchange rate unavailable' : null,
    }];
  }));
  const subtotal = (ids: string[]) => {
    const groups = sumDisplayMoney(ids.flatMap((id): DisplayMoney[] => {
      const row = amounts.get(id);
      return row ? [{ amount: row.amount.toString(), currency: row.currency, rateUnavailable: Boolean(row.rateNote) }] : [];
    }));
    if (!groups.length) return { amount: 0, currency, rateNote: null };
    if (groups.length === 1) return {
      amount: new Prisma.Decimal(groups[0].amount),
      currency: groups[0].currency,
      rateNote: groups[0].rateUnavailable ? 'Exchange rate unavailable' : null,
    };
    return {
      amount: groups.map((group) => `${group.amount} ${group.currency}`).join(' + '),
      currency: null,
      rateNote: 'Exchange rate unavailable',
    };
  };
  return { amounts, totals, subtotal };
}
