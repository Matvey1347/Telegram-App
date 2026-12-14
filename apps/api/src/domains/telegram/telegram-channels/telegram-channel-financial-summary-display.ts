import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { valueCurrentMoney } from '../../../common/value-dated-money';

type MoneyGroup = {
  object: Record<string, unknown>;
  fields: readonly string[];
  labelCurrency: boolean;
  source?: unknown;
};

const financeFields = ['acquisitionCost', 'totalSpend', 'totalAdSpend', 'avgCpa', 'activeCpa'];
const economicsFields = ['invested', 'purchasePrice', 'revenue', 'adSpend', 'remainingToBreakEven', 'estimatedAdPrice'];
const formats = ['h24', 'h48', 'h72', 'permanent'];

function moneyObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? { ...value }
    : undefined;
}

function financialGroups(financial: Record<string, unknown>) {
  const groups: MoneyGroup[] = [];
  const economics = moneyObject(financial.assetEconomics);
  const pricing = moneyObject(economics?.formatPricing);
  if (economics) financial.assetEconomics = economics;
  if (economics && pricing) economics.formatPricing = pricing;
  groups.push({ object: financial, fields: financeFields, labelCurrency: true });
  if (economics) groups.push({ object: economics, fields: economicsFields, labelCurrency: true });
  if (pricing) {
    groups.push({ object: pricing, fields: ['cpm'], labelCurrency: true });
    const pricingCurrency = pricing.currency;
    for (const format of formats) {
      const window = moneyObject(pricing[format]);
      if (!window) continue;
      groups.push({ object: window, fields: ['estimatedPrice'], labelCurrency: false, source: pricingCurrency });
      pricing[format] = window;
    }
  }
  return groups;
}

export async function valueChannelSummarySnapshots(
  conversion: CurrencyConversionService,
  workspaceId: string,
  currency: string,
  snapshots: ReadonlyArray<Record<string, unknown>>,
  extraGroups: MoneyGroup[] = [],
) {
  const valuesBySnapshot = snapshots.map((snapshot) => ({ ...snapshot }));
  const groups = [...extraGroups, ...valuesBySnapshot.flatMap(financialGroups)];
  const entries = groups.flatMap(({ object, fields, labelCurrency, source }) =>
    fields.flatMap((field) => object[field] == null ? [] : [{ object, field, labelCurrency,
      amount: String(object[field]), currency: String(source ?? object.currency ?? currency),
    }]),
  );
  const values = await valueCurrentMoney(conversion, workspaceId, currency, entries);
  const missing = new Set(entries.filter((_, index) => values[index].rateUnavailable).map(({ object }) => object));
  for (const [index, { object, field, labelCurrency }] of entries.entries()) {
    if (missing.has(object)) {
      object.rateNote = 'Exchange rate unavailable';
    } else {
      object[field] = Number(values[index].amount);
      if (labelCurrency) object.currency = currency;
    }
  }
  return valuesBySnapshot;
}
