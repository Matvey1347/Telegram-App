import { lockAccountCurrency } from '../../finance/accounts/account-currency-lock';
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
  ConvertDealDto,
  UpdateTelegramAdSalePaymentDto,
} from './dto';
import { decimal, exactSum } from './domain/decimal';
import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';
import {
  assertConsistentCashPayment,
  assertExpectedEditVersion,
  assertPaymentReplayMatches,
  assertPlacementFinancialEdit,
  fullyAllocatedChannel,
  loadPaymentPlacements,
  nextPaymentVersion,
  paymentInclude,
  paymentVersionWhere,
  repairPaymentStats,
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
    if (existing) {
      assertPaymentReplayMatches(existing, saleId, dto);
      if (sale.advertiserId)
        await repairPaymentStats(operations, workspaceId, saleId);
    }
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

  const write = () =>
    operations.prisma.$transaction(
      async (tx) => {
        await verifyPaymentAccount(tx, workspaceId, account.id, dto.currency);
        const currentSale = await tx.telegramAdSale.findFirst({
          where: { id: saleId, workspaceId },
          select: {
            advertiserId: true,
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
        const receipt = await recordReceipt(
          tx,
          workspaceId,
          userId,
          sale,
          dto,
          placements,
          category,
          rate,
        );
        if (currentSale.advertiserId) {
          await operations.recalculateAdvertiserStats(
            workspaceId,
            currentSale.advertiserId,
            tx,
          );
        }
        return receipt;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  const recover = async (
    error: unknown,
    retry = 0,
  ): ReturnType<typeof write> => {
    const code =
      error instanceof Prisma.PrismaClientKnownRequestError ? error.code : '';
    // A retry can also find the competing receipt as money already allocated.
    if (retry || ['P2002', 'P2034'].includes(code)) {
      const replay = await findIdempotent();
      if (replay) return replay;
    }
    // PostgreSQL may cancel this write before the competing one commits, so there is
    // nothing to replay yet. It left no trace, and the key admits only one receipt.
    if (key && code === 'P2034' && retry < 2)
      return write().catch((next) => recover(next, retry + 1));
    return rethrowPaymentWriteConflict(error);
  };
  const payment = await write().catch((error) => recover(error));
  return operations.mapPayment(payment);
}

export async function recordReceipt(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  userId: string,
  sale: { id: string; assignedMemberId?: string | null },
  dto: CreateTelegramAdSalePaymentDto,
  placements: Parameters<typeof fullyAllocatedChannel>[2],
  category: { id: string; name: string },
  rate: number,
) {
  const { allocations } = dto;
  const key = dto.idempotencyKey?.trim() || null;
  const paidAt = new Date(dto.paidAt);
  // A checkout is recognised on a repeat by its key: a later payment under it would change what the repeat finds.
  if (
    key &&
    (await tx.telegramAdSale.count({
      where: { workspaceId, idempotencyKey: key },
    }))
  )
    throw new ConflictException('This idempotency key belongs to a sale');
  await lockAccountCurrency(tx, [
    { id: dto.accountId, currency: dto.currency },
  ]);
  const transaction = await tx.transaction.create({
    data: {
      workspaceId,
      accountId: dto.accountId,
      telegramChannelId: fullyAllocatedChannel(
        dto.amount,
        allocations,
        placements,
      ),
      type: TransactionType.income,
      amount: decimal(dto.amount),
      currency: dto.currency,
      amountInPrimaryCurrency: decimal(dto.amount).times(rate),
      exchangeRateToPrimary: decimal(rate),
      category: category.name,
      categoryId: category.id,
      description: dto.notes?.trim() || `Telegram ad sale payment ${sale.id}`,
      date: paidAt,
      assignedMemberId: sale.assignedMemberId ?? null,
      createdByUserId: userId,
    },
  });
  return tx.telegramAdSalePayment.create({
    data: {
      workspaceId,
      telegramAdSaleId: sale.id,
      accountId: dto.accountId,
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
}

export function leadPrices(
  placements: { id: string }[],
  unitPrice: number,
  count: number,
) {
  const cents = decimal(unitPrice).times(count).times(100).toNumber();
  if (
    !placements.length ||
    !Number.isSafeInteger(cents) ||
    cents < 1 ||
    !decimal(cents / 100)
      .times(100)
      .eq(cents)
  )
    throw new BadRequestException('Invalid placement total');
  // With no per-channel counts, split cents evenly and assign the remainder in stable ID order.
  const allocations = placements
    .map(({ id }, index) => ({
      placementId: id,
      amount:
        (Math.floor(cents / placements.length) +
          Number(index < cents % placements.length)) /
        100,
    }))
    .filter((a) => a.amount > 0);
  return { cents, allocations };
}

export async function convertDeal(
  operations: Pick<
    TelegramAdSalesOperations,
    'prisma' | 'recalculateAdvertiserStats' | 'workspace'
  >,
  userId: string,
  saleId: string,
  dto: ConvertDealDto,
) {
  const workspaceId = await operations.workspace(userId);
  const where = { id: saleId, workspaceId };
  const sale = await operations.prisma
    .$transaction(
      async (tx) => {
        const current = await tx.telegramAdSale.findFirst({
          where,
          select: {
            settlementCurrency: true,
            externalAgreedAmount: true,
            payments: {
              where: { workspaceId, status: 'ACTIVE' },
              select: { id: true, amount: true },
            },
          },
        });
        if (!current) throw new NotFoundException('Deal not found');
        const placements = await loadPaymentPlacements(tx, workspaceId, saleId);
        const total =
          current.externalAgreedAmount ??
          exactSum(placements.map((p) => p.agreedPrice));
        if (total.toNumber() !== dto.expectedAmount)
          throw new ConflictException('Deal amount changed; reload and retry');
        const leads = dto.dealKind === 'LEADS';
        if (leads && dto.paymentLater) {
          if (
            !total.isZero() ||
            current.payments.length ||
            placements.some(
              (p) =>
                p.currency !== current.settlementCurrency ||
                !decimal(p.agreedPrice).isZero(),
            ) ||
            (dto.count !== undefined && dto.unitPrice === undefined)
          )
            throw new BadRequestException(
              'Only an unpaid leads deal without debt can be deferred',
            );
          return tx.telegramAdSale.update({
            where,
            data: {
              dealKind: 'LEADS',
              financeSkipped: false,
              leadUnitPrice: dto.unitPrice ?? null,
              leadCount: dto.count ?? null,
            },
            select: {
              id: true,
              advertiserId: true,
              dealKind: true,
              leadCount: true,
              leadUnitPrice: true,
            },
          });
        }
        if (leads) {
          const active = placements
            .filter((p) => p.status !== 'CANCELLED' && p.status !== 'MISSED')
            .sort((a, b) => a.id.localeCompare(b.id));
          const { cents } = leadPrices(active, dto.unitPrice!, dto.count!);
          const amount = cents / 100;
          if (!total.eq(amount)) {
            if (
              placements.some(
                (p) =>
                  p.currency !== current.settlementCurrency ||
                  (!active.includes(p) && !p.agreedPrice.isZero()),
              )
            )
              throw new BadRequestException(
                'Resolve inactive or mixed currency placements before repricing',
              );
            // Repricing changes only what is owed: receipts are money already
            // received and are never rewritten; a higher amount stays unpaid.
            if (exactSum(current.payments.map((p) => p.amount)).gt(amount))
              throw new BadRequestException(
                'Adjust individual receipts before repricing',
              );
            const received = active.map((p) =>
              exactSum(
                p.paymentAllocations
                  .filter((a) => a.payment.status === 'ACTIVE')
                  .map((a) => a.amount),
              ),
            );
            const rest = decimal(amount).minus(exactSum(received));
            const shares = rest.isZero()
              ? []
              : leadPrices(active, rest.toNumber(), 1).allocations;
            for (const [index, p] of active.entries()) {
              const price = received[index].plus(
                shares.find((a) => a.placementId === p.id)?.amount ?? 0,
              );
              await assertPlacementFinancialEdit(
                tx,
                workspaceId,
                saleId,
                p.id,
                p.currency,
                p.currency,
                price,
                true,
              );
              await tx.telegramAdSalePlacement.update({
                where: { id: p.id, workspaceId },
                data: { agreedPrice: price },
              });
            }
          }
        }
        return tx.telegramAdSale.update({
          where,
          data: {
            dealKind: dto.dealKind,
            leadUnitPrice: leads ? dto.unitPrice : null,
            leadCount: leads ? dto.count : null,
            ...(leads && current.externalAgreedAmount !== null
              ? {
                  externalAgreedAmount: decimal(dto.unitPrice!).times(
                    dto.count!,
                  ),
                }
              : {}),
          },
          select: {
            id: true,
            advertiserId: true,
            dealKind: true,
            leadCount: true,
            leadUnitPrice: true,
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )
    .catch(rethrowPaymentWriteConflict);
  if (sale.advertiserId)
    await operations.recalculateAdvertiserStats(workspaceId, sale.advertiserId);
  return sale;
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
  const write = async (tx: Prisma.TransactionClient) => {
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
                  dto.notes?.trim() || `Telegram ad sale payment ${sale.id}`,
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
  };
  const updated = await operations.prisma
    .$transaction(write, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    })
    .catch(rethrowPaymentWriteConflict);
  if (sale.advertiserId) {
    await operations.recalculateAdvertiserStats(workspaceId, sale.advertiserId);
  }
  return operations.mapPayment(updated);
}

export { voidPayment } from './telegram-ad-sales-payment-void';
export { changeSaleCurrency } from './telegram-ad-sales-currency-change';
