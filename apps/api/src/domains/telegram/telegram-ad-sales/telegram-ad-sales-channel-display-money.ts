import { Prisma, type TelegramAdPriceSnapshot } from '@prisma/client';
import type {
  DisplayMoney,
  TelegramAdChannelAnalyticsResponse,
} from '@telegram-system/shared';
import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import {
  sumDisplayMoney,
  valueDatedMoney,
} from '../../../common/value-dated-money';
import { decimal } from './domain/decimal';
import type { AdSalesAnalyticsDataset } from './telegram-ad-sales-analytics-dataset-reader';
import { outstandingAdSalesPlacement } from './telegram-ad-sales-analytics-utils';

const batchSize = 500;
type PlacementMoney = Pick<
  AdSalesAnalyticsDataset['placements'][number],
  | 'id'
  | 'sale'
  | 'currency'
  | 'agreedPrice'
  | 'recommendedPrice'
  | 'scheduledAt'
  | 'publishedAt'
  | 'status'
  | 'paymentAllocations'
  | 'recognizedAllocations'
>;

export async function valueAdSalesChannelMoney<
  T extends {
    performance: { actualViewsFinal: number };
    recentSales: Array<{ placementId: string }>;
  },
>(
  conversion: CurrencyConversionService,
  workspaceId: string,
  currency: string,
  analytics: T,
  placements: PlacementMoney[],
  latestPrice: Pick<
    TelegramAdPriceSnapshot,
    'calculatedAt' | 'recommendedPrice' | 'currency'
  > | null,
  range: { from: Date; to: Date },
) {
  const amounts = placements.flatMap((placement) => {
    const { id, sale, agreedPrice, recommendedPrice } = placement;
    const source = { currency: placement.currency, date: sale.createdAt };
    const recognizedAt = placement.publishedAt ?? placement.scheduledAt;
    const underpricing = Prisma.Decimal.max(
      decimal(recommendedPrice).sub(agreedPrice),
      0,
    );
    return [
      { ...source, id: `agreed:${id}`, amount: agreedPrice.toString() },
      {
        ...source,
        id: `outstanding:${id}`,
        amount: outstandingAdSalesPlacement(placement).toString(),
      },
      { ...source, id: `underpricing:${id}`, amount: underpricing.toString() },
      ...(recognizedAt >= range.from && recognizedAt <= range.to
        ? placement.recognizedAllocations.map((allocation, index) => ({
            id: `paid:${id}:${index}`,
            amount: allocation.amount.toString(),
            currency: placement.currency,
            date: allocation.paidAt,
          }))
        : []),
    ];
  });
  if (latestPrice) {
    amounts.push({
      id: 'recommended',
      amount: latestPrice.recommendedPrice.toString(),
      currency: latestPrice.currency,
      date: latestPrice.calculatedAt,
    });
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
  const zero = { amount: '0', currency };
  const totals = (prefix: string) => {
    const money = [...valued]
      .filter(
        ([id, amount]) =>
          id.startsWith(prefix) && !decimal(amount.amount).isZero(),
      )
      .map(([, amount]) => amount);
    return money.length ? sumDisplayMoney(money) : [zero];
  };
  const views = analytics.performance.actualViewsFinal;
  return {
    ...analytics,
    displayMoney: {
      recommendedPrice: valued.get('recommended') ?? zero,
      paidRevenue: totals('paid:'),
      actualCpm:
        views > 0
          ? totals('agreed:').map((money) => ({
              ...money,
              amount: decimal(money.amount).mul(1_000).div(views).toString(),
            }))
          : [zero],
      underpricing: totals('underpricing:'),
      outstanding: totals('outstanding:'),
    } satisfies NonNullable<TelegramAdChannelAnalyticsResponse['displayMoney']>,
    recentSales: analytics.recentSales.map((sale) => ({
      ...sale,
      displayAgreedPrice: valued.get(`agreed:${sale.placementId}`),
    })),
  };
}
