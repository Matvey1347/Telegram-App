import { Prisma } from '@prisma/client';
import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { valueDatedMoney } from '../../../common/value-dated-money';

export async function valueWorkbookRows<K extends string, Row extends { id: string; currency: string } & Record<K, Prisma.Decimal | null>>(
  conversion: Pick<CurrencyConversionService, 'prepareHistoricalRateSources'>,
  workspaceId: string,
  currency: string,
  rows: Row[],
  dateFor: (row: Row) => Date,
  fields: readonly K[],
) {
  const valued: Array<Row & { rateNote: string | null }> = [];
  const batchSize = 500;
  for (let offset = 0; offset < rows.length; offset += batchSize) {
    const batch = rows.slice(offset, offset + batchSize);
    const values = await valueDatedMoney(conversion, workspaceId, currency, batch.flatMap((row) => {
      const date = dateFor(row);
      return fields.flatMap((field) => {
        const amount = row[field];
        return amount == null ? [] : [{
          id: `${row.id}:${field}`,
          currency: row.currency,
          amount: amount.toString(),
          date,
        }];
      });
    }));
    for (const row of batch) {
      const amounts = fields.map((field) => values.get(`${row.id}:${field}`));
      if (amounts.some((amount) => amount?.rateUnavailable)) {
        valued.push({ ...row, rateNote: 'Exchange rate unavailable' });
        continue;
      }
      const converted = Object.fromEntries(fields.map((field, index) => {
        const amount = amounts[index];
        return [field, amount == null ? null : new Prisma.Decimal(amount.amount)];
      }));
      valued.push({ ...row, ...converted, currency, rateNote: null });
    }
  }
  return valued;
}
