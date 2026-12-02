import type { PrismaService } from '../../../prisma/prisma.service';
import type { ComparisonRange } from './dashboard-comparison-period';
import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { valueDashboardTransactions } from './dashboard-transaction-valuation';

export async function readComparisonSales(
  prisma: PrismaService,
  workspaceId: string,
  range: ComparisonRange,
  currency: string,
  conversion: CurrencyConversionService,
  includeFinance: boolean,
) {
  // A deal is counted once, in the period it was created, if ultimately sold.
  // Do not count the same deal again in the payment/publication period.
  const statuses = ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'] as const;
  const sales = await prisma.telegramAdSale.findMany({
    where: {
      workspaceId,
      status: { in: [...statuses] },
      createdAt: { gte: range.from, lte: range.to },
    },
    select: {
      id: true,
      createdAt: true,
      advertiserId: true,
      externalChannelOwner: true,
      placements: {
        where: {
          workspaceId,
          status: { notIn: ['DRAFT', 'CANCELLED', 'MISSED'] },
        },
        select: {
          agreedPrice: includeFinance,
          currency: includeFinance,
          telegramChannel: {
            select: {
              adminLinks: {
                where: { workspaceId },
                select: { id: true },
                take: 1,
              },
            },
          },
        },
      },
    },
  });
  const external = sales.filter(
    (sale) =>
      sale.externalChannelOwner != null ||
      sale.placements.some(
        ({ telegramChannel }) => !telegramChannel.adminLinks.length,
      ),
  ).length;
  const ids = [
    ...new Set(
      sales.flatMap(({ advertiserId }) => (advertiserId ? [advertiserId] : [])),
    ),
  ];
  const previous = ids.length
    ? await prisma.telegramAdSale.groupBy({
        by: ['advertiserId'],
        where: {
          workspaceId,
          advertiserId: { in: ids },
          status: { in: [...statuses] },
          createdAt: { lt: range.from },
        },
        _count: true,
      })
    : [];
  const repeat = new Set(previous.map(({ advertiserId }) => advertiserId));
  const counts = new Map<string, number>();
  for (const sale of sales)
    if (sale.advertiserId)
      counts.set(sale.advertiserId, (counts.get(sale.advertiserId) ?? 0) + 1);
  for (const [id, count] of counts) if (count > 1) repeat.add(id);
  const prices = includeFinance
    ? await valueDashboardTransactions({
        transactions: sales.flatMap((sale) =>
          sale.placements.map((placement) => ({
            date: sale.createdAt,
            amount: placement.agreedPrice,
            currency: placement.currency,
            amountInPrimaryCurrency: 0,
          })),
        ),
        primaryCurrency: currency,
        workspaceId,
        conversionService: conversion,
      })
    : [];
  return {
    sold: sales.length,
    internal: sales.length - external,
    external,
    averageCheck:
      includeFinance &&
      sales.length &&
      sales.every((sale) => sale.placements.length)
        ? prices.reduce(
            (sum, price) => sum + Number(price.amountInPrimaryCurrency),
            0,
          ) / sales.length
        : null,
    repeatClients: repeat.size,
  };
}
