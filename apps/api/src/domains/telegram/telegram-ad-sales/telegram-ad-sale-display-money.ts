import { Prisma, TelegramAdSalePaymentStatus } from '@prisma/client';
import type { DisplayMoney } from '@telegram-system/shared';
import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import {
  sumDisplayMoney,
  valueDatedMoney,
} from '../../../common/value-dated-money';
import type { getSaleDetails } from './telegram-ad-sales-sale-projections';

export async function valueSaleDetailMoney(
  conversion: CurrencyConversionService,
  workspaceId: string,
  currency: string,
  sale: Awaited<ReturnType<typeof getSaleDetails>>,
) {
  const placements = sale.placements ?? [];
  const payments = (sale.payments ?? []).filter(
    ({ status }) => status !== TelegramAdSalePaymentStatus.VOIDED,
  );
  const values = await valueDatedMoney(conversion, workspaceId, currency, [
    ...placements.map((row) => ({
      id: `placement:${row.id}`,
      date: sale.createdAt,
      amount: row.agreedPrice.toString(),
      currency: row.currency,
    })),
    ...payments.flatMap((payment) => [
      {
        id: `payment:${payment.id}`,
        date: payment.paidAt,
        amount: payment.amount.toString(),
        currency: payment.currency,
      },
      ...(payment.allocations ?? []).map((row) => ({
        id: `allocation:${row.id}`,
        date: payment.paidAt,
        amount: row.amount.toString(),
        currency: row.currency,
      })),
    ]),
    ...(sale.externalAgreedAmount == null
      ? []
      : [
          {
            id: 'external',
            date: sale.createdAt,
            amount: sale.externalAgreedAmount.toString(),
            currency: sale.settlementCurrency,
          },
        ]),
  ]);
  const money = (id: string) => values.get(id)!;
  const agreed = sumDisplayMoney(
    sale.externalAgreedAmount != null
      ? [money('external')]
      : placements.map(({ id }) => money(`placement:${id}`)),
  );
  const displayAgreedByCurrency = agreed.length
    ? agreed
    : [{ amount: '0', currency }];

  const allocations = new Map<string, DisplayMoney[]>();
  for (const payment of payments) {
    for (const allocation of payment.allocations ?? []) {
      const placementId = allocation.telegramAdSalePlacementId;
      const amounts = allocations.get(placementId) ?? [];
      amounts.push(money(`allocation:${allocation.id}`));
      allocations.set(placementId, amounts);
    }
  }
  const freePlacements = placements.every((row) => row.agreedPrice.lte(0));
  const splitPayments =
    freePlacements && placements.length
      ? sumDisplayMoney(
          payments.map(({ id }) => money(`payment:${id}`)),
        ).filter(({ amount }) => new Prisma.Decimal(amount).gt(0))
      : [];
  const displayPlacementAmounts = Object.fromEntries(
    placements.map(({ id }, index) => {
      const allocated = allocations.get(id);
      if (allocated?.length) return [id, sumDisplayMoney(allocated)];
      if (!splitPayments.length) return [id, [money(`placement:${id}`)]];
      return [
        id,
        splitPayments.map((entry) => {
          const total = new Prisma.Decimal(entry.amount);
          const base = total
            .div(placements.length)
            .toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);
          const amount =
            index === placements.length - 1 ? total.sub(base.mul(index)) : base;
          return { ...entry, amount: amount.toFixed() };
        }),
      ];
    }),
  );
  return {
    displayAgreedByCurrency,
    displayAgreedAmount:
      displayAgreedByCurrency.length === 1
        ? displayAgreedByCurrency[0]
        : undefined,
    displayPlacementAmounts,
    displayPaymentAmounts: Object.fromEntries(
      payments.map(({ id }) => [id, money(`payment:${id}`)]),
    ),
  };
}
