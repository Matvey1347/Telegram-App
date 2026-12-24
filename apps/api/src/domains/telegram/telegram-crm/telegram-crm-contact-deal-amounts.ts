import { Prisma, TelegramAdSalePaymentStatus } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { settleSale } from '../telegram-ad-sales/domain/sale-settlement';
import type {
  ActiveDealTotals,
  PaymentSummaryRow,
} from './telegram-crm-contact-read-model';

export async function loadCrmActiveDealTotals(
  prisma: PrismaService,
  workspaceId: string,
  deals: Array<{
    id: string;
    dealKind: string;
    externalAgreedAmount: Prisma.Decimal | null;
  }>,
) {
  if (!deals.length) return new Map<string, ActiveDealTotals>();
  const dealIds = deals.map(({ id }) => id);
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
    deals.map(({ id: dealId, dealKind, externalAgreedAmount }) => {
      const agreed = externalAgreedAmount ?? agreedByDeal.get(dealId) ?? new Prisma.Decimal(0);
      const paid = paidByDeal.get(dealId) ?? new Prisma.Decimal(0);
      return [
        dealId,
        {
          agreedAmount: agreed.toString(),
          paidAmount: paid.toString(),
          paymentStatus: settleSale({ dealKind, paid, agreed }).status,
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
        SUM(COALESCE(sale."externalAgreedAmount", placement_totals.agreed, 0)) AS "agreedAmount",
        SUM(COALESCE(payment_totals.paid, 0)) AS "paidAmount",
        -- The rule of settleSale: one payment settles every deal but one paid per request.
        SUM(CASE
          WHEN COALESCE(payment_totals.paid, 0) > 0 AND sale."dealKind"::text <> 'LEADS' THEN 0
          ELSE GREATEST(
            ROUND(COALESCE(sale."externalAgreedAmount", placement_totals.agreed, 0), 2) - ROUND(COALESCE(payment_totals.paid, 0), 2),
            0
          )
        END) AS "outstandingAmount"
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
