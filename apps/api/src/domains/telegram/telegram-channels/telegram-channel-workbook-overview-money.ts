import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { valueCurrentMoney } from '../../../common/value-dated-money';
import type { TelegramChannelWorkbookChannel } from './telegram-channel-workbook-data.service';

const thresholdFields = [
  ['Target CPA from', 'targetCpaFrom'], ['Target CPA to', 'targetCpa'],
  ['Acceptable CPA from', 'acceptableCpaFrom'], ['Acceptable CPA to', 'acceptableCpa'],
  ['Stop CPA from', 'stopCpaFrom'], ['Stop CPA to', 'stopCpa'],
] as const;
const financeFields = ['acquisitionCost', 'totalSpend', 'totalAdSpend', 'avgCpa', 'activeCpa'];
const economicsFields = ['invested', 'purchasePrice', 'revenue', 'adSpend', 'remainingToBreakEven', 'estimatedAdPrice'];
const formats = ['h24', 'h48', 'h72', 'permanent'];

function moneyObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? { ...value }
    : undefined;
}

export async function valueWorkbookOverview(
  conversion: CurrencyConversionService,
  workspaceId: string,
  currency: string,
  channel?: TelegramChannelWorkbookChannel,
  financialSummary?: Record<string, unknown>,
) {
  const thresholds: Record<string, unknown> | undefined = channel ? {
    ...Object.fromEntries(thresholdFields.map(([, key]) => [key, channel[key]])),
    currency: channel.kpiCurrency || currency,
  } : undefined;
  const financial = financialSummary ? { ...financialSummary } : undefined;
  const economics = moneyObject(financial?.assetEconomics);
  const pricing = moneyObject(economics?.formatPricing);
  if (financial && economics) financial.assetEconomics = economics;
  if (economics && pricing) economics.formatPricing = pricing;
  const groups: { object: Record<string, unknown>; fields: string[]; labelCurrency: boolean; source?: unknown }[] = [];
  if (thresholds) groups.push({ object: thresholds, fields: thresholdFields.map(([, key]) => key), labelCurrency: true });
  if (financial) groups.push({ object: financial, fields: financeFields, labelCurrency: true });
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
  const settings: Array<[string, unknown]> = thresholds ? thresholdFields.map(([label, key]) => [label, thresholds[key]]) : [];
  if (thresholds && settings.some(([, value]) => value != null)) {
    settings.push(['KPI currency', thresholds.currency]);
    if (thresholds.rateNote) settings.push(['KPI rate note', thresholds.rateNote]);
  }
  return { settings, financial };
}
