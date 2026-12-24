import { classifyCampaignCpa, type AdCampaignResultMoney } from '@telegram-system/shared';
import type { Prisma } from '@prisma/client';
import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { adCampaignValuationDate } from '../ad-campaign-valuation-date';

type KpiValue = Prisma.Decimal | number | null;
export type CampaignMoneyInput = Parameters<typeof adCampaignValuationDate>[0] & {
  currency: string;
  costAmount: number;
  activeCpa?: KpiValue;
  analytics: { attributedCount?: number | null };
  inviteLinkHistorySummary?: { peakTotalAttributed: number } | null;
  telegramChannel?: {
    kpiCurrency?: string | null;
    adBaseCurrency?: string | null;
    targetCpaFrom?: KpiValue;
    targetCpa?: KpiValue;
    acceptableCpaFrom?: KpiValue;
    acceptableCpa?: KpiValue;
    stopCpaFrom?: KpiValue;
    stopCpa?: KpiValue;
  } | null;
};

export async function valueCampaignResults(
  conversion: Pick<CurrencyConversionService, 'prepareHistoricalRateSources'>,
  workspaceId: string,
  target: string,
  items: CampaignMoneyInput[],
): Promise<AdCampaignResultMoney[]> {
  const inputs = items.map((item) => ({
    item,
    date: adCampaignValuationDate(item),
    kpiCurrency:
      item.telegramChannel?.kpiCurrency ??
      item.telegramChannel?.adBaseCurrency ??
      item.currency,
  }));
  const foreignDates = inputs
    .filter(
      ({ item, kpiCurrency }) =>
        item.currency !== target || kpiCurrency !== target,
    )
    .map(({ date }) => date);
  const sources = foreignDates.length
    ? await conversion.prepareHistoricalRateSources(
        workspaceId,
        foreignDates,
      )
    : undefined;
  return Promise.all(
    inputs.map(async ({ item, date, kpiCurrency }) => {
      const source = sources?.get(date.toISOString());
      const rate = (currency: string) =>
        currency === target ? 1 : source?.getRate(currency, target);
      const spendRate = await rate(item.currency);
      const spend = item.costAmount * (spendRate ?? 1);
      const attributed = item.analytics.attributedCount ?? 0;
      const peak = item.inviteLinkHistorySummary?.peakTotalAttributed ?? 0;
      const cpa = attributed > 0 ? spend / attributed : null;
      const peakCpa = cpa != null && peak > attributed ? spend / peak : null;
      let kpi: AdCampaignResultMoney['kpi'] = null;
      const kpiRate =
        cpa == null || spendRate == null ? null : await rate(kpiCurrency);
      const channel = item.telegramChannel;
      if (kpiRate != null && channel) {
        const threshold = (value: KpiValue | undefined) =>
          value == null ? null : Number(value) * kpiRate;
        const thresholds = {
          targetCpaFrom: threshold(channel.targetCpaFrom),
          targetCpa: threshold(channel.targetCpa),
          acceptableCpaFrom: threshold(channel.acceptableCpaFrom),
          acceptableCpa: threshold(channel.acceptableCpa),
          stopCpaFrom: threshold(channel.stopCpaFrom ?? channel.stopCpa),
        };
        kpi = { ...thresholds, status: classifyCampaignCpa(cpa, thresholds) };
      }
      const resultMoney: AdCampaignResultMoney = {
        currency: spendRate == null ? item.currency : target,
        rateUnavailable: spendRate == null,
        spend,
        cpa,
        ...(item.activeCpa != null ? { activeCpa: Number(item.activeCpa) * (spendRate ?? 1) } : {}),
        peakCpa,
        kpi,
      };
      return resultMoney;
    }),
  );
}
