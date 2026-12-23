import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PayLeadsDto } from './dto';
import { decimal } from './domain/decimal';
import {
  loadPaymentPlacements,
  rethrowPaymentWriteConflict,
  validatePaymentAllocations,
  verifyPaymentAccount,
} from './telegram-ad-sale-payment-write';
import { leadPrices, recordReceipt } from './telegram-ad-sales-payments';
import { payableLeads } from './telegram-ad-sales-sale-list-query';
import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';

export async function payLeads(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'workspace'
    | 'prisma'
    | 'resolveSystemCategory'
    | 'resolveRateToPrimary'
    | 'invalidateAvailabilityCache'
    | 'recalculateAdvertiserStats'
  >,
  userId: string,
  dto: PayLeadsDto,
  assignedMemberId?: string,
) {
  const workspaceId = await operations.workspace(userId);
  const { accountId, currency, paidAt } = dto;
  const { rate } = await operations.resolveRateToPrimary(
    workspaceId,
    currency,
    new Date(paidAt),
  );
  const category = await operations.resolveSystemCategory(
    workspaceId,
    'channel_advertising_revenue',
  );
  const advertisers = new Set<string>();
  const receiptKey = (saleId: string) =>
    dto.idempotencyKey?.trim()
      ? `${dto.idempotencyKey.trim()}:${saleId}`
      : null;
  const alreadyRecorded = async () => {
    const keys = dto.sales.flatMap(({ saleId }) => receiptKey(saleId) ?? []);
    if (!keys.length) return false;
    const found = await operations.prisma.telegramAdSalePayment.count({
      where: { workspaceId, idempotencyKey: { in: keys } },
    });
    return found === keys.length;
  };
  // Repeated submit (double click, client retry): the receipts already exist, so
  // nothing is created and totals and lead counts are not doubled.
  if (await alreadyRecorded()) return;
  await operations.prisma
    .$transaction(
      async (tx) => {
        await verifyPaymentAccount(tx, workspaceId, accountId, currency);
        for (const { saleId, count } of dto.sales) {
          const key = receiptKey(saleId);
          if (
            key &&
            (await tx.telegramAdSalePayment.findFirst({
              where: { workspaceId, idempotencyKey: key },
              select: { id: true },
            }))
          )
            continue;
          // A deal that already has receipts is topped up: the new leads and their
          // price are added on top; earlier receipts are never rewritten.
          const sale = await tx.telegramAdSale.findFirst({
            where: {
              workspaceId,
              id: saleId,
              ...payableLeads,
              settlementCurrency: currency,
              assignedMemberId,
            },
            select: {
              id: true,
              assignedMemberId: true,
              advertiserId: true,
              leadCount: true,
              externalAgreedAmount: true,
            },
          });
          if (!sale)
            throw new ConflictException('Reload lead deals and check currency');
          const allPlacements = await loadPaymentPlacements(
            tx,
            workspaceId,
            saleId,
          );
          const topUp =
            (await tx.telegramAdSalePayment.count({
              where: {
                workspaceId,
                telegramAdSaleId: saleId,
                status: 'ACTIVE',
              },
            })) > 0;
          const placements = allPlacements
            .filter((p) => p.status !== 'CANCELLED' && p.status !== 'MISSED')
            .sort((a, b) => a.id.localeCompare(b.id));
          if (
            !topUp &&
            allPlacements.some(
              (p) =>
                !placements.includes(p) && !decimal(p.agreedPrice).isZero(),
            )
          )
            throw new ConflictException('Reload lead deals and check currency');
          const { cents, allocations } = leadPrices(
            placements,
            dto.unitPrice,
            count,
          );
          await tx.telegramAdSale.update({
            where: { id: saleId, workspaceId },
            data: {
              leadUnitPrice: dto.unitPrice,
              leadCount: topUp ? (sale.leadCount ?? 0) + count : count,
              // The external total is the deal amount: it moves with the placements.
              ...(sale.externalAgreedAmount === null
                ? {}
                : {
                    externalAgreedAmount: decimal(cents / 100).plus(
                      topUp ? sale.externalAgreedAmount : 0,
                    ),
                  }),
            },
          });
          validatePaymentAllocations(
            cents / 100,
            allocations,
            placements,
            true,
            currency,
          );
          // The first receipt replaces the planned amount (like the count above);
          // later receipts are added on top of what the deal already owes.
          for (const p of placements) {
            const amount =
              allocations.find((a) => a.placementId === p.id)?.amount ?? 0;
            await tx.telegramAdSalePlacement.update({
              where: { id: p.id, workspaceId },
              data: {
                agreedPrice: topUp
                  ? decimal(p.agreedPrice).plus(amount)
                  : amount,
              },
            });
          }
          await recordReceipt(
            tx,
            workspaceId,
            userId,
            sale,
            {
              accountId,
              currency,
              paidAt,
              amount: cents / 100,
              allocations,
              notes: `${count} × ${dto.unitPrice} ${currency}`,
              idempotencyKey: key,
            },
            placements,
            category,
            rate,
          );
          if (sale.advertiserId) advertisers.add(sale.advertiserId);
        }
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        timeout: 30000,
      },
    )
    .catch(async (error) => {
      // Two identical submits racing: the loser hits the unique key or a
      // serialization failure; the winner's receipts are the result.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ['P2002', 'P2034'].includes(error.code) &&
        (await alreadyRecorded())
      )
        return;
      rethrowPaymentWriteConflict(error);
    });
  operations.invalidateAvailabilityCache(workspaceId);
  for (const id of advertisers)
    await operations.recalculateAdvertiserStats(workspaceId, id);
}
