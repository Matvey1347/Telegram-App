import { Prisma } from '@prisma/client';
import type { DisplayMoney } from '@telegram-system/shared';
import type { CurrencyConversionService } from './currency-conversion.service';

type DatedMoney = { id: string; amount: string; currency: string; date: Date };

export async function valueDatedMoney(
  conversion: CurrencyConversionService,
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
