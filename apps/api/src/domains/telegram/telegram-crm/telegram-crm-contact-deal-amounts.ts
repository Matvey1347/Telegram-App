import { Prisma, TelegramAdSalePaymentStatus } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import type {
  ActiveDealTotals,
  PaymentSummaryRow,
} from './telegram-crm-contact-read-model';

export async function loadCrmActiveDealTotals(
  prisma: PrismaService,
  workspaceId: string,
  dealIds: string[],
) {
  if (!dealIds.length) return new Map<string, ActiveDealTotals>();
  const [placements, payments] = await Promise.all([
    prisma.telegramAdSalePlacement.groupBy({
      by: ['telegramAdSaleId'],
      where: { workspaceId, telegramAdSaleId: { in: dealIds } },
      _sum: { agreedPrice: true },
    }),
    prisma.telegramAdSalePayment.groupBy({
      by: ['telegramAdSaleId'],
      where: {
        workspaceId,
        telegramAdSaleId: { in: dealIds },
        status: TelegramAdSalePaymentStatus.ACTIVE,
      },
      _sum: { amount: true },
    }),
  ]);
  const agreedByDeal = new Map(
    placements.map((row) => [
      row.telegramAdSaleId,
      row._sum.agreedPrice ?? new Prisma.Decimal(0),
    ]),
  );
  const paidByDeal = new Map(
    payments.map((row) => [
      row.telegramAdSaleId,
      row._sum.amount ?? new Prisma.Decimal(0),
    ]),
  );
  return new Map(
    dealIds.map((dealId) => {
      const agreed = agreedByDeal.get(dealId) ?? new Prisma.Decimal(0);
      const paid = paidByDeal.get(dealId) ?? new Prisma.Decimal(0);
      return [
        dealId,
        {
          agreedAmount: agreed.toString(),
          paidAmount: paid.toString(),
          paymentStatus: paymentStatus(paid, agreed),
        },
      ];
    }),
  );
}

export function loadCrmContactPaymentSummary(
  prisma: PrismaService,
  workspaceId: string,
  contactId: string,
) {
  return prisma.$queryRaw<PaymentSummaryRow[]>(Prisma.sql`
      SELECT
        sale."settlementCurrency" AS currency,
        SUM(COALESCE(placement_totals.agreed, 0)) AS "agreedAmount",
        SUM(COALESCE(payment_totals.paid, 0)) AS "paidAmount",
        SUM(GREATEST(
          COALESCE(placement_totals.agreed, 0) - COALESCE(payment_totals.paid, 0),
          0
        )) AS "outstandingAmount"
      FROM "TelegramAdSale" sale
      LEFT JOIN LATERAL (
        SELECT SUM(placement."agreedPrice") AS agreed
        FROM "TelegramAdSalePlacement" placement
        WHERE placement."telegramAdSaleId" = sale.id
      ) placement_totals ON TRUE
      LEFT JOIN LATERAL (
        SELECT SUM(payment.amount) AS paid
        FROM "TelegramAdSalePayment" payment
        WHERE payment."telegramAdSaleId" = sale.id
          AND payment.status::text = ${TelegramAdSalePaymentStatus.ACTIVE}
      ) payment_totals ON TRUE
      WHERE sale."workspaceId" = ${workspaceId}
        AND sale."advertiserId" = ${contactId}
      GROUP BY sale."settlementCurrency"
      ORDER BY sale."settlementCurrency" ASC
    `);
}

function paymentStatus(
  paid: Prisma.Decimal,
  agreed: Prisma.Decimal,
): ActiveDealTotals['paymentStatus'] {
  if (paid.eq(0)) return 'UNPAID';
  if (paid.lt(agreed)) return 'PARTIALLY_PAID';
  if (paid.eq(agreed)) return 'PAID';
  return 'OVERPAID';
}
