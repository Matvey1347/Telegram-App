import type { DisplayMoney } from '@telegram-system/shared';
import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import {
  sumDisplayMoney,
  valueDatedMoney,
} from '../../../common/value-dated-money';

type SlotMoney = {
  id: string;
  saleId: string;
  financeSkipped: boolean;
  displayAgreedPrice?: DisplayMoney;
  displaySaleReceived?: DisplayMoney[];
};
type MoneyRow = { currency: string; amount: { toString(): string } };
const batchSize = 500;

export async function valueAdSalesAvailability(
  conversion: CurrencyConversionService,
  workspaceId: string,
  currency: string,
  slots: ReadonlyArray<{ existingPlacement: SlotMoney | null }>,
  sales: ReadonlyArray<{
    id: string;
    createdAt: Date;
    payments: Array<MoneyRow & { paidAt: Date }>;
  }>,
  placements: ReadonlyArray<{
    id: string;
    telegramAdSaleId: string;
    currency: string;
    agreedPrice: MoneyRow['amount'];
  }>,
) {
  const visible = slots.flatMap(({ existingPlacement }) =>
    existingPlacement && !existingPlacement.financeSkipped
      ? [existingPlacement]
      : [],
  );
  const saleIds = new Set(visible.map(({ saleId }) => saleId));
  const placementIds = new Set(visible.map(({ id }) => id));
  const salesById = new Map(
    sales.filter(({ id }) => saleIds.has(id)).map((sale) => [sale.id, sale]),
  );
  const amounts = placements.flatMap((placement) => {
    const sale = salesById.get(placement.telegramAdSaleId);
    return sale && placementIds.has(placement.id)
      ? [
          {
            id: `placement:${placement.id}`,
            amount: placement.agreedPrice.toString(),
            currency: placement.currency,
            date: sale.createdAt,
          },
        ]
      : [];
  });
  for (const sale of salesById.values()) {
    for (const [index, payment] of sale.payments.entries()) {
      amounts.push({
        id: `payment:${sale.id}:${index}`,
        amount: payment.amount.toString(),
        currency: payment.currency,
        date: payment.paidAt,
      });
    }
  }
  const valued = new Map<string, DisplayMoney>();
  for (let index = 0; index < amounts.length; index += batchSize) {
    const batch = await valueDatedMoney(
      conversion,
      workspaceId,
      currency,
      amounts.slice(index, index + batchSize),
    );
    for (const [id, amount] of batch) valued.set(id, amount);
  }
  const received = new Map(
    [...salesById.values()].map(({ id, payments }) => {
      const values = payments.map(
        (_, index) => valued.get(`payment:${id}:${index}`)!,
      );
      return [
        id,
        values.length ? sumDisplayMoney(values) : [{ amount: '0', currency }],
      ];
    }),
  );
  for (const slot of visible) {
    slot.displayAgreedPrice = valued.get(`placement:${slot.id}`);
    slot.displaySaleReceived = received.get(slot.saleId);
  }
}
