import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { valueHistoricalAmounts } from '../../../common/analytics/historical-amount-valuation';
import { Prisma } from '@prisma/client';
import {
  adSaleRecognitionPaymentSelect,
  adSaleRecognitionReceiptSelect,
  splitAdSaleReceipt,
} from './domain/ad-sale-revenue-recognition';
import { PrismaService } from '../../../prisma/prisma.service';

export type AdSalesAnalyticsDatasetParams = {
  workspaceId: string;
  from: Date;
  to: Date;
  channelIds?: string[];
  networkId?: string | null;
  networkMode?: 'SALE_CONTEXT' | 'CURRENT_CHANNELS';
};

export function adSalesAnalyticsPlacementWhere(
  params: AdSalesAnalyticsDatasetParams,
): Prisma.TelegramAdSalePlacementWhereInput {
  return {
    workspaceId: params.workspaceId,
    ...(params.networkId && params.networkMode !== 'CURRENT_CHANNELS'
      ? { telegramChannelNetworkId: params.networkId }
      : {}),
    ...(params.channelIds?.length
      ? { telegramChannelId: { in: params.channelIds } }
      : {}),
    OR: [
      { scheduledAt: { gte: params.from, lte: params.to } },
      { publishedAt: { gte: params.from, lte: params.to } },
      { sale: { createdAt: { gte: params.from, lte: params.to } } },
    ],
  };
}

const datasetPaymentSelect = {
  ...adSaleRecognitionPaymentSelect,
  transaction: {
    select: {
      ...adSaleRecognitionReceiptSelect,
      telegramAdSalePayment: false,
    },
  },
} satisfies Prisma.TelegramAdSalePaymentSelect;
type DatasetPayment = Prisma.TelegramAdSalePaymentGetPayload<{
  select: typeof datasetPaymentSelect;
}>;

export class TelegramAdSalesAnalyticsDatasetReader {
  constructor(
    private readonly prisma: PrismaService,
    private readonly conversion: CurrencyConversionService,
  ) {}

  async read(params: AdSalesAnalyticsDatasetParams) {
    const placements = await this.prisma.telegramAdSalePlacement.findMany({
      where: adSalesAnalyticsPlacementWhere(params),
      select: {
        id: true,
        workspaceId: true,
        telegramAdSaleId: true,
        telegramChannelId: true,
        telegramChannelNetworkId: true,
        telegramAdProductId: true,
        pricingSnapshotId: true,
        status: true,
        scheduledAt: true,
        timezone: true,
        expectedViews: true,
        recommendedPrice: true,
        minimumPrice: true,
        agreedPrice: true,
        currency: true,
        publishedAt: true,
        plannedDeleteAt: true,
        deletedAt: true,
        lastDeletionError: true,
        actualViews24h: true,
        actualViews48h: true,
        actualViewsFinal: true,
        actualReactionsFinal: true,
        actualCpm: true,
        createdAt: true,
        sale: {
          select: {
            id: true,
            advertiserName: true,
            status: true,
            createdAt: true,
            settlementCurrency: true,
            dealKind: true,
            leadCount: true,
            // A payment settles the whole deal, whatever placement it was allocated to.
            payments: {
              where: { status: 'ACTIVE', amount: { gt: 0 } },
              select: { id: true },
            },
          },
        },
        paymentAllocations: { select: { telegramAdSalePaymentId: true } },
      },
      orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
    });
    const channelIds = [
      ...new Set(placements.map((placement) => placement.telegramChannelId)),
    ];
    const paymentIds = [
      ...new Set(
        placements.flatMap((placement) =>
          placement.paymentAllocations.map(
            (allocation) => allocation.telegramAdSalePaymentId,
          ),
        ),
      ),
    ];
    const [channels, payments] = await Promise.all([
      channelIds.length
        ? this.prisma.telegramChannel.findMany({
            where: { workspaceId: params.workspaceId, id: { in: channelIds } },
            select: { id: true, title: true, username: true, photoUrl: true },
          })
        : [],
      paymentIds.length
        ? this.prisma.telegramAdSalePayment.findMany({
            where: {
              workspaceId: params.workspaceId,
              id: { in: paymentIds },
              status: 'ACTIVE',
              transaction: { workspaceId: params.workspaceId, deletedAt: null },
            },
            select: datasetPaymentSelect,
          })
        : Promise.resolve<DatasetPayment[]>([]),
    ]);
    const receipts = payments.flatMap(({ transaction, ...payment }) =>
      transaction
        ? [
            {
              ...transaction,
              storedAmountInPrimaryCurrency:
                transaction.amountInPrimaryCurrency,
              telegramAdSalePayment: payment,
            },
          ]
        : [],
    );
    const eligibleReceipts = receipts.filter(
      (row) => splitAdSaleReceipt(row, params.workspaceId).slices.length > 0,
    );
    const workspace = eligibleReceipts.length
      ? await this.prisma.workspace.findUniqueOrThrow({
          where: { id: params.workspaceId },
          select: { primaryCurrency: true },
        })
      : null;
    const valuedReceipts = workspace
      ? await valueHistoricalAmounts({
          transactions: eligibleReceipts,
          workspaceId: params.workspaceId,
          primaryCurrency: workspace.primaryCurrency,
          conversionService: this.conversion,
        })
      : [];
    const valuedByReceipt = new Map(valuedReceipts.map((row) => [row.id, row]));
    type RecognizedAllocation = {
      amount: Prisma.Decimal;
      amountInPrimaryCurrency: Prisma.Decimal;
      paidAt: Date;
      payment: { status: import('@prisma/client').TelegramAdSalePaymentStatus };
    };
    const allocationsByPlacement = new Map<string, RecognizedAllocation[]>();
    const recognizedByPlacement = new Map<string, RecognizedAllocation[]>();
    const append = (
      target: Map<string, RecognizedAllocation[]>,
      placementId: string,
      allocation: RecognizedAllocation,
    ) => {
      const list = target.get(placementId) ?? [];
      list.push(allocation);
      target.set(placementId, list);
    };
    for (const { transaction, ...payment } of payments) {
      if (!transaction) continue;
      // Contractual allocations describe actual held/allocated cash, not whether
      // delivery qualifies as recognized revenue. Over-allocation is quarantined
      // for revenue but must not turn an already paid placement into debt.
      if (
        payment.workspaceId === params.workspaceId &&
        payment.sale.workspaceId === params.workspaceId &&
        transaction.workspaceId === params.workspaceId &&
        transaction.type === 'income'
      ) {
        for (const allocation of payment.allocations) {
          const placement = allocation.placement;
          if (
            allocation.workspaceId !== params.workspaceId ||
            placement.workspaceId !== params.workspaceId ||
            placement.telegramAdSaleId !== payment.telegramAdSaleId ||
            placement.telegramChannel.workspaceId !== params.workspaceId ||
            allocation.currency !== payment.currency ||
            placement.currency !== payment.currency ||
            allocation.amount.lte(0)
          )
            continue;
          append(allocationsByPlacement, placement.id, {
            amount: allocation.amount,
            amountInPrimaryCurrency: allocation.amount.mul(
              payment.exchangeRateToPrimary,
            ),
            paidAt: payment.paidAt,
            payment: { status: 'ACTIVE' },
          });
        }
      }
      const valued = valuedByReceipt.get(transaction.id);
      if (!valued) continue;
      for (const slice of splitAdSaleReceipt(valued, params.workspaceId)
        .slices) {
        append(recognizedByPlacement, slice.placementId, {
          amount: new Prisma.Decimal(slice.amount),
          amountInPrimaryCurrency: new Prisma.Decimal(
            slice.amountInPrimaryCurrency,
          ),
          paidAt: payment.paidAt,
          payment: { status: 'ACTIVE' },
        });
      }
    }
    return {
      placements: placements.map((placement) => ({
        ...placement,
        paymentAllocations: allocationsByPlacement.get(placement.id) ?? [],
        recognizedAllocations: recognizedByPlacement.get(placement.id) ?? [],
      })),
      channels: [...channels],
    };
  }

  async sumAgreedRevenue(params: AdSalesAnalyticsDatasetParams) {
    const result = await this.prisma.telegramAdSalePlacement.aggregate({
      where: adSalesAnalyticsPlacementWhere(params),
      _sum: { agreedPrice: true },
    });
    return result._sum.agreedPrice ?? new Prisma.Decimal(0);
  }
}

export type AdSalesAnalyticsDataset = Awaited<
  ReturnType<TelegramAdSalesAnalyticsDatasetReader['read']>
>;
