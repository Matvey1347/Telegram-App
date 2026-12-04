import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, TelegramAdSalePaymentStatus } from '@prisma/client';
import type {
  DeleteTelegramAdSalePaymentOptions,
  TelegramAdSalePaymentDeletionResult,
} from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramAdSalesService } from './telegram-ad-sales.service';
import {
  assertExpectedEditVersion,
  paymentVersionWhere,
  rethrowPaymentWriteConflict,
} from './telegram-ad-sale-payment-write';

@Injectable()
export class TelegramAdSalePaymentDeletionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
    private readonly adSales: TelegramAdSalesService,
  ) {}

  async deleteActivePayment(
    userId: string,
    saleId: string,
    paymentId: string,
    options: DeleteTelegramAdSalePaymentOptions = {},
  ): Promise<TelegramAdSalePaymentDeletionResult> {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const payment = await this.prisma.telegramAdSalePayment.findFirst({
      where: {
        id: paymentId,
        workspaceId,
        telegramAdSaleId: saleId,
        sale: { workspaceId },
      },
      select: {
        id: true,
        workspaceId: true,
        telegramAdSaleId: true,
        updatedAt: true,
        transactionId: true,
        reversalTransactionId: true,
        status: true,
        sale: { select: { advertiserId: true } },
      },
    });
    if (!payment) {
      throw new NotFoundException('Telegram ad sale payment not found');
    }
    if (
      payment.status === TelegramAdSalePaymentStatus.VOIDED ||
      payment.reversalTransactionId
    ) {
      throw new BadRequestException(
        'Voided payments cannot be deleted because their reversal history must be preserved',
      );
    }

    assertExpectedEditVersion(payment.updatedAt, options.expectedUpdatedAt);

    await this.prisma
      .$transaction(
        async (tx) => {
          if (options.clearDealAmount) {
            const activePayments = await tx.telegramAdSalePayment.count({
              where: {
                workspaceId,
                telegramAdSaleId: saleId,
                id: { not: payment.id },
                status: TelegramAdSalePaymentStatus.ACTIVE,
              },
            });
            if (activePayments) {
              throw new BadRequestException(
                'Cannot clear deal amounts while other active payments exist',
              );
            }
          }
          await tx.telegramAdSalePayment.delete({
            where: paymentVersionWhere(payment),
          });
          if (payment.transactionId) {
            // Explicit deal-side deletion is not a generic Trash action. Keeping a
            // soft-deleted receipt after dropping its payment would allow restoring
            // orphaned cash and advertising revenue. Use void for audit history.
            await tx.transaction.delete({
              where: { id: payment.transactionId, workspaceId },
            });
          }
          if (options.clearDealAmount) {
            await tx.telegramAdSalePlacement.updateMany({
              where: { workspaceId, telegramAdSaleId: saleId },
              data: { agreedPrice: 0 },
            });
          }
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      )
      .catch(rethrowPaymentWriteConflict);
    if (payment.sale.advertiserId) {
      await this.adSales.recalculateAdvertiserStats(
        workspaceId,
        payment.sale.advertiserId,
      );
    }
    return {
      paymentId: payment.id,
      transactionId: payment.transactionId,
      dealAmountCleared: Boolean(options.clearDealAmount),
    };
  }
}
