import type { DisplayMoney, MutualPromotionFolderListItem } from '@telegram-system/shared';
import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { valueDatedMoney } from '../../../common/value-dated-money';

type Channel = Pick<MutualPromotionFolderListItem['channels'][number], 'role' | 'stats'> &
  Partial<Pick<MutualPromotionFolderListItem['channels'][number], 'kpi'>>;
type MoneyRow = { channel: Channel; date: Date };
const priceFields = ['subscriberPrice', 'retainedSubscriberPrice'] as const;
const kpiFields = ['targetFrom', 'targetTo', 'acceptableFrom', 'acceptableTo', 'stopFrom', 'stopTo'] as const;

function amountRows<K extends string>(
  group: { currency: string | null } & Record<K, number | null>,
  fields: readonly K[],
  index: number,
  date: Date,
) {
  const { currency } = group;
  if (!currency) return [];
  return fields.flatMap((field) => {
    const amount = group[field];
    return amount == null ? [] : [{ id: `${index}:${field}`, amount: String(amount), currency, date }];
  });
}

function assignAmounts<K extends string>(
  group: { currency: string | null; rateUnavailable?: boolean } & Record<K, number | null>,
  fields: readonly K[],
  index: number,
  currency: string,
  amounts: Map<string, DisplayMoney>,
) {
  if (fields.some((field) => amounts.get(`${index}:${field}`)?.rateUnavailable)) {
    group.rateUnavailable = true;
    return;
  }
  const values: Record<K, number | null> = group;
  for (const field of fields) {
    const value = amounts.get(`${index}:${field}`);
    if (!value) continue;
    values[field] = Number(value.amount);
    group.currency = currency;
  }
}

export async function valueMutualPromotionMoney(
  conversion: CurrencyConversionService,
  workspaceId: string,
  currency: string,
  rows: MoneyRow[],
) {
  const paid = rows.filter(({ channel }) => channel.role === 'PAID' && channel.stats.subscriberPrice != null);
  const entries = paid.flatMap(({ channel, date }, index) => [
    ...amountRows(channel.stats, priceFields, index, date),
    ...(channel.kpi ? amountRows(channel.kpi, kpiFields, index, date) : []),
  ]);
  const amounts = await valueDatedMoney(conversion, workspaceId, currency, entries);
  paid.forEach(({ channel }, index) => {
    assignAmounts(channel.stats, priceFields, index, currency, amounts);
    if (channel.kpi) assignAmounts(channel.kpi, kpiFields, index, currency, amounts);
  });
}
