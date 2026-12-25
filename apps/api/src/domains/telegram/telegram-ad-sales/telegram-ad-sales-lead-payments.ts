import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { splitLeadsPayment } from '@telegram-system/shared';
import { PayLeadsDto } from './dto';
import { decimal, exactSum } from './domain/decimal';
import {
  loadPaymentPlacements,
  rethrowPaymentWriteConflict,
  validatePaymentAllocations,
  verifyPaymentAccount,
} from './telegram-ad-sale-payment-write';
import { leadPrices, recordReceipt } from './telegram-ad-sales-payments';
import { payableLeads } from './telegram-ad-sales-sale-list-query';
import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';

/** What each deal gets: its own price × count, or its part of the one total amount. */
function paymentLines(dto: PayLeadsDto) {
  const { totalAmount } = dto;
  const lines = dto.sales.map((sale) => ({
    ...sale,
    unitPrice: sale.unitPrice ?? dto.unitPrice,
  }));
  const priced = lines.filter((line) => line.unitPrice || line.count);
  if (
    totalAmount === undefined
      ? lines.some((line) => !line.unitPrice || !line.count || line.amount)
      : priced.length > 0 ||
        lines.some((l) => l.amount === undefined || l.paidAmount === undefined)
  )
    throw new BadRequestException(
      'Give either a price and a count for every deal, or one total amount with the part and the received amount of every deal',
    );
  if (
    totalAmount !== undefined &&
    decimal(totalAmount).times(100).lt(lines.length)
  )
    throw new BadRequestException(
      'The total amount is too small for the selected deals',
    );
  return lines;
}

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
  const { accountId, currency, paidAt, totalAmount } = dto;
  const lines = paymentLines(dto);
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
  const paymentKey = dto.idempotencyKey?.trim();
  const receiptKey = (saleId: string) =>
    paymentKey ? `${paymentKey}:${saleId}` : null;
  /** The key repeats a payment only with the same deals, amounts, account and currency. */
  const alreadyRecorded = async (
    client: Pick<Prisma.TransactionClient, 'telegramAdSalePayment'>,
  ) => {
    if (!paymentKey) return false;
    const found = await client.telegramAdSalePayment.findMany({
      where: { workspaceId, idempotencyKey: { startsWith: `${paymentKey}:` } },
      select: {
        idempotencyKey: true,
        telegramAdSaleId: true,
        accountId: true,
        currency: true,
        amount: true,
      },
    });
    const receipts = new Map(
      found
        .filter((r) => r.idempotencyKey === receiptKey(r.telegramAdSaleId))
        .map((r) => [r.telegramAdSaleId, r]),
    );
    if (!receipts.size) return false;
    const same =
      receipts.size === lines.length &&
      lines.every((line) => {
        const receipt = receipts.get(line.saleId);
        return (
          receipt?.accountId === accountId &&
          receipt.currency === currency &&
          decimal(receipt.amount).eq(
            line.amount ?? decimal(line.unitPrice!).times(line.count!),
          )
        );
      });
    if (!same)
      throw new ConflictException(
        'This request was already used for another payment',
      );
    return true;
  };
  // Repeated submit (double click, client retry): the receipts already exist, so
  // nothing is created and totals and lead counts are not doubled.
  if (await alreadyRecorded(operations.prisma)) return;
  await operations.prisma
    .$transaction(
      async (tx) => {
        if (await alreadyRecorded(tx)) return;
        await verifyPaymentAccount(tx, workspaceId, accountId, currency);
        let shares: Record<string, number> | null = null;
        if (totalAmount !== undefined) {
          const plans = await tx.telegramAdSale.findMany({
            where: { workspaceId, id: { in: lines.map((l) => l.saleId) } },
            select: { id: true, leadUnitPrice: true, leadCount: true },
          });
          if (plans.length !== lines.length)
            throw new ConflictException('Reload lead deals and check currency');
          shares = splitLeadsPayment(totalAmount, plans);
        }
        for (const line of lines) {
          const { saleId, count, unitPrice } = line;
          const key = receiptKey(saleId);
          // A deal that already has receipts is topped up: the new leads and their
          // price are added on top; earlier receipts are never rewritten.
          const sale = await tx.telegramAdSale.findFirst({
            where: {
              workspaceId,
              id: saleId,
              ...payableLeads,
              settlementCurrency: currency,
              assignedMemberId,
              advertiserId: dto.advertiserId,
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
          const receipts = await tx.telegramAdSalePayment.findMany({
            where: { workspaceId, telegramAdSaleId: saleId, status: 'ACTIVE' },
            select: { amount: true },
          });
          const topUp = receipts.length > 0;
          // The same money under another key: a second window or person has already
          // recorded it, so the deal is not what the user saw any more.
          if (
            line.paidAmount !== undefined &&
            !exactSum(receipts.map((r) => r.amount)).eq(line.paidAmount)
          )
            throw new ConflictException('Reload lead deals and check payments');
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
            shares ? shares[saleId] : unitPrice!,
            shares ? 1 : count!,
          );
          // The agreed prices behind the split have changed since the user saw the parts.
          if (shares && !decimal(cents / 100).eq(line.amount!))
            throw new ConflictException('Reload lead deals and check amounts');
          await tx.telegramAdSale.update({
            where: { id: saleId, workspaceId },
            data: {
              // One amount says nothing about leads: the agreed price and count stay.
              ...(shares
                ? {}
                : {
                    leadUnitPrice: unitPrice,
                    leadCount: topUp ? (sale.leadCount ?? 0) + count! : count,
                  }),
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
              notes: shares
                ? `${cents / 100} / ${totalAmount} ${currency}`
                : `${count} × ${unitPrice} ${currency}`,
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
        (error instanceof ConflictException ||
          (error instanceof Prisma.PrismaClientKnownRequestError &&
            ['P2002', 'P2034'].includes(error.code))) &&
        (await alreadyRecorded(operations.prisma))
      )
        return;
      rethrowPaymentWriteConflict(error);
    });
  operations.invalidateAvailabilityCache(workspaceId);
  for (const id of advertisers)
    await operations.recalculateAdvertiserStats(workspaceId, id);
}
