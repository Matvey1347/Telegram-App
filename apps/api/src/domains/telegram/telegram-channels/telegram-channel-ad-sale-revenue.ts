import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { valueHistoricalAmounts } from '../../../common/analytics/historical-amount-valuation';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  adSaleRecognitionPaymentSelect,
  adSaleRecognitionReceiptSelect,
  splitAdSaleReceipt,
} from '../telegram-ad-sales/domain/ad-sale-revenue-recognition';

/** Batch across requested channels, validating each complete payment even if only
 * one of its placements belongs to the selected channels. */
export async function loadChannelAdSaleRevenue(
  prisma: PrismaService,
  workspaceId: string,
  channelIds: string[],
) {
  const payments = await prisma.telegramAdSalePayment.findMany({
    where: {
      workspaceId,
      status: 'ACTIVE',
      transaction: { workspaceId, deletedAt: null, type: 'income' },
      allocations: {
        some: {
          placement: { workspaceId, telegramChannelId: { in: channelIds } },
        },
      },
    },
    select: {
      ...adSaleRecognitionPaymentSelect,
      transaction: {
        select: {
          ...adSaleRecognitionReceiptSelect,
          telegramAdSalePayment: false,
        },
      },
    },
  });
  const selectedChannels = new Set(channelIds);
  return payments.flatMap(({ transaction, ...payment }) => {
    if (!transaction) return [];
    return splitAdSaleReceipt(
      { ...transaction, telegramAdSalePayment: payment },
      workspaceId,
    )
      .slices.filter((slice) => selectedChannels.has(slice.channelId))
      .map((slice) => ({
        ...slice,
        currency: payment.currency,
        paidAt: payment.paidAt,
        placement: { telegramChannelId: slice.channelId },
      }));
  });
}

type ChannelRevenue = Awaited<
  ReturnType<typeof loadChannelAdSaleRevenue>
>[number];

/** Keep valuation on the cash receipt date, never move the conversion date
 * when the placement moves. Stored historical amount is validated upstream. */
export async function valueChannelAdSaleRevenue(
  rows: ChannelRevenue[],
  workspaceId: string,
  primaryCurrency: string,
  conversion: CurrencyConversionService,
) {
  const valued = await valueHistoricalAmounts({
    transactions: rows.map((row) => ({
      ...row,
      date: row.paidAt,
      recognitionDate: row.date,
    })),
    workspaceId,
    primaryCurrency,
    conversionService: conversion,
  });
  return valued.map(({ recognitionDate, ...row }) => ({
    ...row,
    date: recognitionDate,
  }));
}
