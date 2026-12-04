import { Injectable } from '@nestjs/common';
import { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { Prisma } from '@prisma/client';
import type { DashboardSalesMix } from '@telegram-system/shared';
import { readDashboardMutualPromotion } from './dashboard-mutual-promotion';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramChannelTrafficAttributionService } from '../../telegram/telegram-channels/telegram-channel-traffic-attribution.service';
import {
  adSaleRecognitionReceiptSelect,
  adSaleRecognitionWhere,
  splitAdSaleReceipt,
} from '../../telegram/telegram-ad-sales/domain/ad-sale-revenue-recognition';
import { dashboardRecognitionRange } from './dashboard-ad-sale-recognition';
import { valueDashboardTransactions } from './dashboard-transaction-valuation';

@Injectable()
export class DashboardInsightsReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly traffic: TelegramChannelTrafficAttributionService,
    private readonly conversion: CurrencyConversionService,
  ) {}

  async trafficForPeriod(workspaceId: string, from: Date, to: Date) {
    // Archived channels still contribute to historical reporting.
    const channels = await this.prisma.telegramChannel.findMany({
      where: { workspaceId },
      select: { id: true },
    });
    return this.traffic.periodLinkActivity(
      workspaceId,
      channels.map(({ id }) => id),
      from,
      to,
    );
  }

  mutualPromotionForPeriod(workspaceId: string, from: Date, to: Date) {
    return readDashboardMutualPromotion(this.prisma, workspaceId, from, to);
  }

  subscriberChangeForPeriod(
    workspaceId: string,
    from: Date,
    to: Date,
    channelIds?: string[],
  ): Promise<
    {
      telegramChannelId: string;
      opening: number;
      closing: number;
      openingAt: Date;
      closingAt: Date;
      partial: boolean;
    }[]
  > {
    if (channelIds?.length === 0) return Promise.resolve([]);
    return this.prisma.$queryRaw<
      {
        telegramChannelId: string;
        opening: number;
        closing: number;
        openingAt: Date;
        closingAt: Date;
        partial: boolean;
      }[]
    >`
      SELECT channel."id" AS "telegramChannelId",
        COALESCE(before_period."subscribersCount", first_in_period."subscribersCount") AS opening,
        latest."subscribersCount" AS closing,
        COALESCE(before_period."collectedAt", first_in_period."collectedAt") AS "openingAt",
        latest."collectedAt" AS "closingAt",
        before_period."collectedAt" IS NULL AND channel."createdAt" < ${from} AS partial
      FROM "TelegramChannel" channel
      LEFT JOIN LATERAL (
        SELECT sample."subscribersCount", sample."collectedAt"
        FROM "TelegramChannelAudienceSnapshot" sample
        WHERE sample."workspaceId" = ${workspaceId} AND sample."telegramChannelId" = channel."id"
          AND sample."collectedAt" >= channel."createdAt" AND sample."collectedAt" <= ${from}
          AND sample."subscribersCount" IS NOT NULL
        ORDER BY sample."collectedAt" DESC, sample."id" DESC LIMIT 1
      ) before_period ON TRUE
      LEFT JOIN LATERAL (
        SELECT sample."subscribersCount", sample."collectedAt"
        FROM "TelegramChannelAudienceSnapshot" sample
        WHERE before_period."collectedAt" IS NULL
          AND sample."workspaceId" = ${workspaceId} AND sample."telegramChannelId" = channel."id"
          AND sample."collectedAt" >= GREATEST(channel."createdAt", ${from})
          AND sample."collectedAt" <= ${to} AND sample."subscribersCount" IS NOT NULL
        ORDER BY sample."collectedAt" ASC, sample."id" DESC LIMIT 1
      ) first_in_period ON TRUE
      JOIN LATERAL (
        SELECT sample."subscribersCount", sample."collectedAt"
        FROM "TelegramChannelAudienceSnapshot" sample
        WHERE sample."workspaceId" = ${workspaceId} AND sample."telegramChannelId" = channel."id"
          AND sample."collectedAt" > COALESCE(before_period."collectedAt", first_in_period."collectedAt")
          AND sample."collectedAt" >= ${from} AND sample."collectedAt" <= ${to}
          AND sample."subscribersCount" IS NOT NULL
        ORDER BY sample."collectedAt" DESC, sample."id" DESC LIMIT 1
      ) latest ON TRUE
      WHERE channel."workspaceId" = ${workspaceId}
        AND channel."archivedAt" IS NULL AND NOT channel."isTest"
        ${channelIds ? Prisma.sql`AND channel.id IN (${Prisma.join(channelIds)})` : Prisma.empty}
        AND EXISTS (
          SELECT 1 FROM "TelegramChannelAdminLink" admin
          WHERE admin."workspaceId" = ${workspaceId} AND admin."telegramChannelId" = channel."id"
        )
    `;
  }

  async salesForPeriod(
    workspaceId: string,
    from: Date,
    to: Date,
    includeRevenue = false,
  ) {
    const workspace = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: { timezone: true, primaryCurrency: true },
    });
    const period = dashboardRecognitionRange(from, to, workspace.timezone);
    const [mix] = await this.prisma.$queryRaw<DashboardSalesMix[]>(Prisma.sql`
      SELECT COUNT(*)::float8 AS "total",
        COUNT(*) FILTER (WHERE seller."role" = 'owner')::float8 AS "owner",
        COUNT(*) FILTER (WHERE seller."role" <> 'owner')::float8 AS "otherSellers",
        COUNT(*) FILTER (WHERE seller."id" IS NULL)::float8 AS "unassigned",
        COUNT(*) FILTER (
          WHERE sale."externalChannelOwner" IS NOT NULL
            OR EXISTS (
              SELECT 1 FROM "TelegramAdSalePlacement" placement
              WHERE placement."workspaceId" = sale."workspaceId"
                AND placement."telegramAdSaleId" = sale."id"
                AND placement."status" NOT IN ('DRAFT', 'CANCELLED', 'MISSED')
                AND NOT EXISTS (
                  SELECT 1 FROM "TelegramChannelAdminLink" admin
                  WHERE admin."workspaceId" = placement."workspaceId"
                    AND admin."telegramChannelId" = placement."telegramChannelId"
                )
            )
        )::float8 AS "external"
      FROM "TelegramAdSale" sale
      LEFT JOIN "WorkspaceMember" seller
        ON seller."id" = sale."sellerMemberId" AND seller."workspaceId" = sale."workspaceId"
      WHERE sale."workspaceId" = ${workspaceId}
        AND (
          EXISTS (
            SELECT 1 FROM "TelegramAdSalePayment" payment
            JOIN "Transaction" receipt ON receipt."id" = payment."transactionId"
              AND receipt."workspaceId" = payment."workspaceId"
            WHERE payment."workspaceId" = sale."workspaceId"
              AND payment."telegramAdSaleId" = sale."id"
              AND payment."status" = 'ACTIVE'
              AND receipt."deletedAt" IS NULL
              AND COALESCE(receipt."date", payment."paidAt") BETWEEN ${period.gte} AND ${period.lte}
          )
          OR (
            sale."status" IN ('CONFIRMED', 'IN_PROGRESS', 'COMPLETED')
            AND sale."createdAt" BETWEEN ${period.gte} AND ${period.lte}
          )
          OR (
            sale."status" IN ('RESERVED', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED')
            AND EXISTS (
              SELECT 1 FROM "TelegramAdSalePlacement" placement
              WHERE placement."workspaceId" = sale."workspaceId"
                AND placement."telegramAdSaleId" = sale."id"
                AND placement."status" NOT IN ('DRAFT', 'CANCELLED', 'MISSED')
                AND (
                  placement."scheduledAt" BETWEEN ${period.gte} AND ${period.lte}
                  OR placement."publishedAt" BETWEEN ${period.gte} AND ${period.lte}
                )
            )
          )
        )
    `);
    if (!includeRevenue) return mix;
    const rows = await this.prisma.transaction.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        telegramAdSalePayment: adSaleRecognitionWhere(period),
      },
      select: {
        ...adSaleRecognitionReceiptSelect,
        telegramAdSalePayment: {
          select: {
            ...adSaleRecognitionReceiptSelect.telegramAdSalePayment.select,
            sale: {
              select: {
                ...adSaleRecognitionReceiptSelect.telegramAdSalePayment.select
                  .sale.select,
                sellerMember: {
                  select: {
                    id: true,
                    workspaceId: true,
                    telegramUsername: true,
                    user: { select: { name: true } },
                  },
                },
              },
            },
          },
        },
      },
    });
    const withStoredAmounts = rows.map((row) => ({
      ...row,
      storedAmountInPrimaryCurrency: row.amountInPrimaryCurrency,
    }));
    const valued = await valueDashboardTransactions({
      transactions: withStoredAmounts,
      primaryCurrency: workspace.primaryCurrency,
      workspaceId,
      conversionService: this.conversion,
    });
    const amounts = new Map<
      string | null,
      { id: string | null; name: string | null; amount: number }
    >();
    for (const row of valued) {
      const sale = row.telegramAdSalePayment?.sale;
      if (!sale || sale.workspaceId !== workspaceId) continue;
      const recognition = splitAdSaleReceipt(row, workspaceId);
      const recognized =
        recognition.slices
          .filter(({ date }) => date >= period.gte && date <= period.lte)
          .reduce((sum, slice) => sum + slice.amountInPrimaryCurrency, 0) +
        (row.date >= period.gte && row.date <= period.lte
          ? recognition.externalCash
          : 0);
      if (!recognized) continue;
      const seller =
        sale.sellerMember?.workspaceId === workspaceId
          ? sale.sellerMember
          : null;
      const id = seller?.id ?? null;
      const current = amounts.get(id) ?? {
        id,
        name: seller?.user.name || seller?.telegramUsername || null,
        amount: 0,
      };
      current.amount += recognized;
      amounts.set(id, current);
    }
    return {
      ...mix,
      revenueBySeller: [...amounts.values()].sort(
        (a, b) => b.amount - a.amount,
      ),
    };
  }
}
