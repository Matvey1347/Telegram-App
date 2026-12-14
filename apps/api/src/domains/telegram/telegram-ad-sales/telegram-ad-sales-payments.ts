import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  TelegramAdSalePaymentStatus,
  TelegramAdSaleStatus,
  TransactionType,
} from '@prisma/client';
import {
  CreateTelegramAdSalePaymentDto,
  UpdateTelegramAdSalePaymentDto,
  VoidTelegramAdSalePaymentDto,
} from './dto';
import { decimal } from './domain/decimal';
import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';
import {
  assertConsistentCashPayment,
  assertExpectedEditVersion,
  assertPaymentReplayMatches,
  fullyAllocatedChannel,
  loadPaymentPlacements,
  nextPaymentVersion,
  paymentInclude,
  paymentVersionWhere,
  rethrowPaymentWriteConflict,
  updatePaymentNotes,
  validatePaymentAllocations,
  verifyPaymentAccount,
} from './telegram-ad-sale-payment-write';

export async function createPayment(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'getSaleDetails'
    | 'mapPayment'
    | 'prisma'
    | 'recalculateAdvertiserStats'
    | 'resolveRateToPrimary'
    | 'resolveSystemCategory'
    | 'workspace'
  >,
  userId: string,
  saleId: string,
  dto: CreateTelegramAdSalePaymentDto,
) {
  const workspaceId = await operations.workspace(userId);
  const sale = await operations.getSaleDetails(workspaceId, saleId);
  const key = dto.idempotencyKey?.trim() || null;
  const findIdempotent = async () => {
    if (!key) return null;
    const existing = await operations.prisma.telegramAdSalePayment.findFirst({
      where: { workspaceId, idempotencyKey: key },
      include: paymentInclude,
    });
    if (existing) assertPaymentReplayMatches(existing, saleId, dto);
    return existing;
  };
  const existing = await findIdempotent();
  if (existing) return operations.mapPayment(existing);
  if (sale.status === TelegramAdSaleStatus.CANCELLED) {
    throw new BadRequestException('Cannot add a payment to a cancelled sale');
  }
  if (dto.currency !== sale.settlementCurrency) {
    throw new BadRequestException(
      'Payment currency must match the deal settlement currency',
    );
  }
  const account = await operations.prisma.account.findFirst({
    where: { id: dto.accountId, workspaceId, isActive: true },
  });
  if (!account) throw new NotFoundException('Account not found');
  if (account.currency !== dto.currency) {
    throw new BadRequestException(
      'Payment currency must match the selected account currency',
    );
  }
  const paidAt = new Date(dto.paidAt);
  const { rate } = await operations.resolveRateToPrimary(
    workspaceId,
    dto.currency,
    paidAt,
  );
  const category = await operations.resolveSystemCategory(
    workspaceId,
    'channel_advertising_revenue',
  );
  const isLegacyFreeSale =
    sale.financeSkipped &&
    sale.placements.length > 0 &&
    sale.placements.every((placement) => Number(placement.agreedPrice) <= 0);
  const allocations = dto.allocations;
  validatePaymentAllocations(
    dto.amount,
    allocations,
    sale.placements,
    isLegacyFreeSale,
    dto.currency,
  );

  const payment = await operations.prisma
    .$transaction(
      async (tx) => {
        await verifyPaymentAccount(tx, workspaceId, account.id, dto.currency);
        const currentSale = await tx.telegramAdSale.findFirst({
          where: { id: saleId, workspaceId },
          select: {
            status: true,
            financeSkipped: true,
            settlementCurrency: true,
          },
        });
        if (
          !currentSale ||
          currentSale.status === TelegramAdSaleStatus.CANCELLED ||
          currentSale.settlementCurrency !== dto.currency
        ) {
          throw new ConflictException(
            'Ad sale changed before payment creation',
          );
        }
        const placements = await loadPaymentPlacements(tx, workspaceId, saleId);
        validatePaymentAllocations(
          dto.amount,
          allocations,
          placements,
          isLegacyFreeSale &&
            currentSale.financeSkipped &&
            placements.every((placement) => placement.agreedPrice.lte(0)),
          dto.currency,
        );
        const transaction = await tx.transaction.create({
          data: {
            workspaceId,
            accountId: account.id,
            telegramChannelId: fullyAllocatedChannel(
              dto.amount,
              allocations,
              placements,
            ),
            type: TransactionType.income,
            amount: decimal(dto.amount),
            currency: account.currency,
            amountInPrimaryCurrency: decimal(dto.amount).times(rate),
            exchangeRateToPrimary: decimal(rate),
            category: category.name,
            categoryId: category.id,
            description:
              dto.notes?.trim() || `Telegram ad sale payment ${sale.id}`,
            date: paidAt,
            assignedMemberId: sale.assignedMemberId ?? null,
            createdByUserId: userId,
          },
        });
        const createdPayment = await tx.telegramAdSalePayment.create({
          data: {
            workspaceId,
            telegramAdSaleId: sale.id,
            accountId: account.id,
            transactionId: transaction.id,
            amount: decimal(dto.amount),
            currency: dto.currency,
            amountInPrimaryCurrency: decimal(dto.amount).times(rate),
            exchangeRateToPrimary: decimal(rate),
            paidAt,
            notes: dto.notes?.trim() || null,
            idempotencyKey: key,
            createdByUserId: userId,
            allocations: {
              create: allocations.map((allocation) => ({
                workspaceId,
                telegramAdSalePlacementId: allocation.placementId,
                amount: decimal(allocation.amount),
                currency: dto.currency,
                amountInPrimaryCurrency: decimal(allocation.amount).times(rate),
              })),
            },
          },
          include: paymentInclude,
        });
        return createdPayment;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )
    .catch(async (error) => {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ['P2002', 'P2034'].includes(error.code)
      ) {
        const replay = await findIdempotent();
        if (replay) return replay;
      }
      rethrowPaymentWriteConflict(error);
    });
  if (sale.advertiserId) {
    await operations.recalculateAdvertiserStats(workspaceId, sale.advertiserId);
  }
  return operations.mapPayment(payment);
}

export async function listPayments(
  operations: Pick<
    TelegramAdSalesOperations,
    'getSaleDetails' | 'mapPayment' | 'prisma' | 'workspace'
  >,
  userId: string,
  saleId: string,
) {
  const workspaceId = await operations.workspace(userId);
  await operations.getSaleDetails(workspaceId, saleId);
  const payments = await operations.prisma.telegramAdSalePayment.findMany({
    where: { workspaceId, telegramAdSaleId: saleId },
    orderBy: { paidAt: 'asc' },
    include: paymentInclude,
  });
  return payments.map((payment) => operations.mapPayment(payment));
}

export async function updatePayment(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'getSaleDetails'
    | 'mapPayment'
    | 'prisma'
    | 'recalculateAdvertiserStats'
    | 'resolveRateToPrimary'
    | 'workspace'
  >,
  userId: string,
  saleId: string,
  paymentId: string,
  dto: UpdateTelegramAdSalePaymentDto,
) {
  const workspaceId = await operations.workspace(userId);
  const sale = await operations.getSaleDetails(workspaceId, saleId);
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
    throw new BadRequestException('Cannot update a voided payment');
  }
  assertExpectedEditVersion(payment.updatedAt, dto.expectedUpdatedAt);
  // Stored amounts stay Decimal. A value the client echoes back as the JSON
  // number it was given (99.9999999999999999996 arrives as 100) is the stored one.
  const echoed = (stored: Prisma.Decimal, sent: number) =>
    stored.equals(sent) || Number(stored) === sent;
  const amount =
    dto.amount === undefined || echoed(payment.amount, dto.amount)
      ? payment.amount
      : dto.amount;
  const allocations =
    dto.allocations?.map((allocation) => ({
      placementId: allocation.placementId,
      amount:
        payment.allocations.find(
          (existing) =>
            existing.telegramAdSalePlacementId === allocation.placementId &&
            echoed(existing.amount, allocation.amount),
        )?.amount ?? allocation.amount,
    })) ??
    payment.allocations.map((allocation) => ({
      placementId: allocation.telegramAdSalePlacementId,
      amount: allocation.amount,
    }));
  const unchangedAllocations =
    dto.allocations === undefined ||
    (allocations.length === payment.allocations.length &&
      new Set(allocations.map((allocation) => allocation.placementId)).size ===
        allocations.length &&
      allocations.every((allocation) =>
        payment.allocations.some(
          (existing) =>
            existing.telegramAdSalePlacementId === allocation.placementId &&
            existing.amount.equals(allocation.amount),
        ),
      ));
  const financialChanges =
    (dto.accountId !== undefined && dto.accountId !== payment.accountId) ||
    !payment.amount.equals(amount) ||
    (dto.currency !== undefined && dto.currency !== payment.currency) ||
    (dto.paidAt !== undefined &&
      new Date(dto.paidAt).getTime() !== payment.paidAt.getTime()) ||
    !unchangedAllocations;
  if (!financialChanges) {
    if (dto.notes === undefined) return operations.mapPayment(payment);
    const updated = await operations.prisma.$transaction((tx) =>
      updatePaymentNotes(tx, payment, dto.notes ?? null),
    );
    return operations.mapPayment(updated);
  }
  assertConsistentCashPayment(payment, workspaceId);
  const accountId = dto.accountId ?? payment.accountId;
  const account = await operations.prisma.account.findFirst({
    where: { id: accountId, workspaceId, isActive: true },
  });
  if (!account) throw new NotFoundException('Account not found');

  const currency = dto.currency ?? payment.currency;
  if (currency !== sale.settlementCurrency) {
    throw new BadRequestException(
      'Payment currency must match the deal settlement currency',
    );
  }
  if (account.currency !== currency) {
    throw new BadRequestException(
      'Payment currency must match the selected account currency',
    );
  }
  const paidAt = dto.paidAt ? new Date(dto.paidAt) : payment.paidAt;
  const isLegacyFreeSale =
    sale.financeSkipped &&
    sale.placements.length > 0 &&
    sale.placements.every((placement) => Number(placement.agreedPrice) <= 0);
  validatePaymentAllocations(
    amount,
    allocations,
    sale.placements,
    isLegacyFreeSale,
    currency,
    paymentId,
  );

  const rate =
    currency === payment.currency &&
    paidAt.getTime() === payment.paidAt.getTime()
      ? payment.exchangeRateToPrimary
      : decimal(
          (await operations.resolveRateToPrimary(workspaceId, currency, paidAt))
            .rate,
        );
  const preserveHistoricalValue =
    currency === payment.currency &&
    paidAt.getTime() === payment.paidAt.getTime();
  const primaryAmount =
    preserveHistoricalValue && payment.amount.equals(amount)
      ? payment.amountInPrimaryCurrency
      : decimal(amount).times(rate);
  const updated = await operations.prisma
    .$transaction(
      async (tx) => {
        await verifyPaymentAccount(tx, workspaceId, account.id, currency);
        const currentSale = await tx.telegramAdSale.findFirst({
          where: { id: saleId, workspaceId, settlementCurrency: currency },
          select: { financeSkipped: true },
        });
        if (!currentSale)
          throw new ConflictException(
            'Deal settlement currency changed; reload and retry',
          );
        const placements = await loadPaymentPlacements(tx, workspaceId, saleId);
        validatePaymentAllocations(
          amount,
          allocations,
          placements,
          isLegacyFreeSale &&
            currentSale.financeSkipped &&
            placements.every((placement) => placement.agreedPrice.lte(0)),
          currency,
          paymentId,
        );
        if (payment.transactionId) {
          await tx.transaction.update({
            where: { id: payment.transactionId, workspaceId, deletedAt: null },
            data: {
              accountId: account.id,
              telegramChannelId: fullyAllocatedChannel(
                amount,
                allocations,
                placements,
              ),
              amount: decimal(amount),
              currency: account.currency,
              amountInPrimaryCurrency: primaryAmount,
              exchangeRateToPrimary: decimal(rate),
              date: paidAt,
              ...(dto.notes === undefined
                ? {}
                : {
                    description:
                      dto.notes?.trim() ||
                      `Telegram ad sale payment ${sale.id}`,
                  }),
              assignedMemberId: sale.assignedMemberId ?? null,
            },
          });
        }
        const replaceAllocations =
          !unchangedAllocations ||
          !preserveHistoricalValue ||
          allocations.length !== payment.allocations.length;
        if (replaceAllocations)
          await tx.telegramAdSalePaymentAllocation.deleteMany({
            where: { telegramAdSalePaymentId: paymentId, workspaceId },
          });
        return tx.telegramAdSalePayment.update({
          where: paymentVersionWhere(payment),
          data: {
            updatedAt: nextPaymentVersion(payment),
            accountId: account.id,
            amount: decimal(amount),
            currency,
            amountInPrimaryCurrency: primaryAmount,
            exchangeRateToPrimary: decimal(rate),
            paidAt,
            ...(dto.notes === undefined
              ? {}
              : { notes: dto.notes?.trim() || null }),
            ...(replaceAllocations
              ? {
                  allocations: {
                    create: allocations.map((allocation) => ({
                      workspaceId,
                      telegramAdSalePlacementId: allocation.placementId,
                      amount: decimal(allocation.amount),
                      currency,
                      amountInPrimaryCurrency: preserveHistoricalValue
                        ? (payment.allocations.find(
                            (existing) =>
                              existing.telegramAdSalePlacementId ===
                                allocation.placementId &&
                              existing.amount.equals(allocation.amount),
                          )?.amountInPrimaryCurrency ??
                          decimal(allocation.amount).times(rate))
                        : decimal(allocation.amount).times(rate),
                    })),
                  },
                }
              : {}),
          },
          include: paymentInclude,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )
    .catch(rethrowPaymentWriteConflict);
  if (sale.advertiserId) {
    await operations.recalculateAdvertiserStats(workspaceId, sale.advertiserId);
  }
  return operations.mapPayment(updated);
}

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
