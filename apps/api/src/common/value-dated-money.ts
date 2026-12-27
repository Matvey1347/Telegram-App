import { Prisma } from '@prisma/client';
import type { DisplayMoney } from '@telegram-system/shared';
import type { CurrencyConversionService } from './currency-conversion.service';

type DatedMoney = { id: string; amount: string; currency: string; date: Date };

export async function valueCurrentMoney(
  conversion: Pick<CurrencyConversionService, 'prepareRateSource'>,
  workspaceId: string,
  target: string,
  amounts: DisplayMoney[],
  ratePolicy?: 'refresh',
): Promise<DisplayMoney[]> {
  const foreign = [...new Set(amounts.filter(({ amount, currency }) =>
    currency !== target && !new Prisma.Decimal(amount).isZero(),
  ).map(({ currency }) => currency))];
  const rates = new Map<string, number | null>();
  if (foreign.length) {
    const source = await conversion.prepareRateSource(workspaceId, undefined,
      ratePolicy === 'refresh' ? { currentBatch: { from: foreign, to: target } } : { refreshMissing: false });
    await Promise.all(foreign.map(async (currency) => rates.set(currency, await source.getRate(currency, target))));
  }
  return amounts.map(({ amount, currency }) => {
    const value = new Prisma.Decimal(amount);
    if (currency === target || value.isZero()) return { amount, currency: target };
    const rate = rates.get(currency);
    return rate == null
      ? { amount, currency, rateUnavailable: true }
      : { amount: value.mul(rate).toString(), currency: target };
  });
}

export async function valueDatedMoney(
  conversion: Pick<CurrencyConversionService, 'prepareHistoricalRateSources'>,
  workspaceId: string,
  target: string,
  amounts: DatedMoney[],
): Promise<Map<string, DisplayMoney>> {
  const foreign = amounts.filter(
    ({ amount, currency }) =>
      currency !== target && !new Prisma.Decimal(amount).isZero(),
  );
  const rates = foreign.length
    ? await conversion.prepareHistoricalRateSources(
        workspaceId,
        foreign.map(({ date }) => date),
      )
    : undefined;
  const values = await Promise.all(
    amounts.map(async ({ id, amount, currency, date }) => {
      if (currency === target || new Prisma.Decimal(amount).isZero()) {
        return [id, { amount, currency: target }] as const;
      }
      const rate = await rates
        ?.get(date.toISOString())
        ?.getRate(currency, target);
      return [
        id,
        rate == null
          ? { amount, currency, rateUnavailable: true }
          : {
              amount: new Prisma.Decimal(amount).mul(rate).toString(),
              currency: target,
            },
      ] as const;
    }),
  );
  return new Map<string, DisplayMoney>(values);
}

export function sumDisplayMoney(amounts: DisplayMoney[]) {
  const totals = new Map<string, DisplayMoney>();
  for (const money of amounts) {
    const { amount, currency } = money;
    const previous = totals.get(currency);
    const total = new Prisma.Decimal(previous?.amount ?? '0').add(amount);
    const rateUnavailable = previous?.rateUnavailable || money.rateUnavailable;
    totals.set(currency, {
      currency,
      amount: total.toFixed(),
      ...(rateUnavailable ? { rateUnavailable } : {}),
    });
  }
  return [...totals.values()].sort((left, right) => left.currency.localeCompare(right.currency));
}
