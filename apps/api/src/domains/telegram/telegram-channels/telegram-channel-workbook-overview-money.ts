import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { valueChannelSummarySnapshots } from './telegram-channel-financial-summary-display';
import type { TelegramChannelWorkbookChannel } from './telegram-channel-workbook-data.service';

const thresholdFields = [
  ['Target CPA from', 'targetCpaFrom'], ['Target CPA to', 'targetCpa'],
  ['Acceptable CPA from', 'acceptableCpaFrom'], ['Acceptable CPA to', 'acceptableCpa'],
  ['Stop CPA from', 'stopCpaFrom'], ['Stop CPA to', 'stopCpa'],
] as const;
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
  const [financial] = await valueChannelSummarySnapshots(
    conversion, workspaceId, currency, financialSummary ? [financialSummary] : [],
    thresholds ? [{ object: thresholds, fields: thresholdFields.map(([, key]) => key), labelCurrency: true }] : [],
  );
  const settings: Array<[string, unknown]> = thresholds ? thresholdFields.map(([label, key]) => [label, thresholds[key]]) : [];
  if (thresholds && settings.some(([, value]) => value != null)) {
    settings.push(['KPI currency', thresholds.currency]);
    if (thresholds.rateNote) settings.push(['KPI rate note', thresholds.rateNote]);
  }
  return { settings, financial };
}
