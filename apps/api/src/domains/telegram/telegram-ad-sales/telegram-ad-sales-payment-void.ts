import { NotFoundException } from '@nestjs/common';
import {
  Prisma,
  TelegramAdSalePaymentStatus,
  TransactionType,
} from '@prisma/client';
import { VoidTelegramAdSalePaymentDto } from './dto';
import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';
import {
  assertConsistentCashPayment,
  assertExpectedEditVersion,
  nextPaymentVersion,
  paymentInclude,
  paymentVersionWhere,
  rethrowPaymentWriteConflict,
} from './telegram-ad-sale-payment-write';

export async function voidPayment(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'mapPayment'
    | 'prisma'
    | 'recalculateAdvertiserStats'
    | 'resolveSystemCategory'
    | 'workspace'
  >,
  userId: string,
  saleId: string,
  paymentId: string,
  dto: VoidTelegramAdSalePaymentDto,
) {
  const workspaceId = await operations.workspace(userId);
  const payment = await operations.prisma.telegramAdSalePayment.findFirst({
    where: {
      id: paymentId,
      workspaceId,
      telegramAdSaleId: saleId,
      sale: { workspaceId },
    },
    include: paymentInclude,
  });
  if (!payment)
    throw new NotFoundException('Telegram ad sale payment not found');
  if (payment.status === TelegramAdSalePaymentStatus.VOIDED) {
    return operations.mapPayment(payment);
  }
  assertExpectedEditVersion(payment.updatedAt, dto.expectedUpdatedAt);
  assertConsistentCashPayment(payment, workspaceId);
  const category = await operations.resolveSystemCategory(
    workspaceId,
    'telegram_ad_sales_reversal',
  );
  const reversed = await operations.prisma
    .$transaction(
      async (tx) => {
        const reversalTransaction = await tx.transaction.create({
          data: {
            workspaceId,
            accountId: payment.accountId,
            telegramChannelId: null,
            type: TransactionType.expense,
            amount: payment.amount,
            currency: payment.account.currency,
            amountInPrimaryCurrency: payment.amountInPrimaryCurrency,
            exchangeRateToPrimary: payment.exchangeRateToPrimary,
            category: category.name,
            categoryId: category.id,
            description: `Void telegram ad sale payment ${payment.id}: ${dto.reason.trim()}`,
            date: new Date(),
            createdByUserId: userId,
          },
        });
        return tx.telegramAdSalePayment.update({
          where: paymentVersionWhere(payment),
          data: {
            updatedAt: nextPaymentVersion(payment),
            status: TelegramAdSalePaymentStatus.VOIDED,
            voidedAt: new Date(),
            voidReason: dto.reason.trim(),
            reversalTransactionId: reversalTransaction.id,
          },
          include: paymentInclude,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )
    .catch(rethrowPaymentWriteConflict);
  const sale = await operations.prisma.telegramAdSale.findFirst({
    where: { id: saleId, workspaceId },
    select: { advertiserId: true },
  });
  if (sale?.advertiserId) {
    await operations.recalculateAdvertiserStats(workspaceId, sale.advertiserId);
  }
  return operations.mapPayment(reversed);
}
