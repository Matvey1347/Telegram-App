import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  Prisma,
  TelegramAdPlacementStatus,
  TelegramAdSalePaymentStatus,
  TransactionType,
} from '@prisma/client';
import { PAYMENT_KEY_TAKEN } from '@telegram-system/shared';
import {
  MONEY_FRACTION_DIGITS,
  MONEY_INTEGER_LIMIT,
  decimal,
  exactSum,
  fitsMoneyColumn,
} from './domain/decimal';

import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';

export async function repairPaymentStats(
  operations: Pick<
    TelegramAdSalesOperations,
    'prisma' | 'recalculateAdvertiserStats'
  >,
  workspaceId: string,
  saleId: string,
) {
  await operations.prisma
    .$transaction(
      async (tx) => {
        const sale = await tx.telegramAdSale.findFirstOrThrow({
          where: { id: saleId, workspaceId },
          select: { advertiserId: true },
        });
        if (sale.advertiserId) {
          await operations.recalculateAdvertiserStats(
            workspaceId,
            sale.advertiserId,
            tx,
          );
        }
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )
    .catch(rethrowPaymentWriteConflict);
}

export function assertConsistentCashPayment(
  payment: Prisma.TelegramAdSalePaymentGetPayload<{
    include: { account: true; transaction: true };
  }>,
  workspaceId: string,
) {
  if (
    !payment.transaction ||
    payment.transaction.deletedAt ||
    payment.transaction.workspaceId !== workspaceId ||
    payment.transaction.accountId !== payment.accountId ||
    payment.transaction.type !== TransactionType.income ||
    payment.transaction.currency !== payment.currency ||
    payment.account.workspaceId !== workspaceId ||
    payment.account.currency !== payment.currency ||
    !payment.transaction.amount.equals(payment.amount) ||
    !payment.transaction.amountInPrimaryCurrency.equals(
      payment.amountInPrimaryCurrency,
    ) ||
    !payment.transaction.exchangeRateToPrimary.equals(
      payment.exchangeRateToPrimary,
    ) ||
    payment.transaction.date.getTime() !== payment.paidAt.getTime()
  ) {
    throw new BadRequestException(
      'Payment has inconsistent cash transaction; review before changing financial fields',
    );
  }
}

type PaymentVersion = {
  id: string;
  workspaceId: string;
  telegramAdSaleId: string;
  updatedAt: Date;
  transactionId: string | null;
};

/** Client precondition supplements the server CAS, preventing an old draft from
 * silently undoing changes committed before this HTTP request started. */
export function assertExpectedEditVersion(
  updatedAt: Date | string,
  expectedUpdatedAt: string | undefined,
) {
  if (
    expectedUpdatedAt !== undefined &&
    new Date(updatedAt).getTime() !== new Date(expectedUpdatedAt).getTime()
  ) {
    throw new ConflictException(
      'Ad sale data changed since it was opened. Reload the deal and retry.',
    );
  }
}

export function paymentVersionWhere(payment: PaymentVersion) {
  return {
    id: payment.id,
    workspaceId: payment.workspaceId,
    telegramAdSaleId: payment.telegramAdSaleId,
    updatedAt: payment.updatedAt,
    status: TelegramAdSalePaymentStatus.ACTIVE,
    AND: { reversalTransactionId: null },
  } satisfies Prisma.TelegramAdSalePaymentWhereUniqueInput;
}

/** The version must advance even for two writes admitted in the same millisecond. */
export function nextPaymentVersion(payment: PaymentVersion): Date {
  return new Date(Math.max(Date.now(), payment.updatedAt.getTime() + 1));
}

/** PostgreSQL stops one of the transactions that wait for each other. */
const DEADLOCK = '40P01';

/** A transaction lost to a concurrent one, in a query or at commit. */
export function isWriteConflict(error: unknown) {
  const known = error instanceof Prisma.PrismaClientKnownRequestError;
  if (known && error.code === 'P2034') return true;
  // A raw query wraps the driver's error, and a commit leaves it as it is.
  const failure = known ? error.meta?.driverAdapterError : error;
  const { cause } = (failure ?? {}) as {
    cause?: { kind?: string; originalCode?: string };
  };
  return (
    cause?.kind === 'TransactionWriteConflict' ||
    cause?.originalCode === DEADLOCK
  );
}

export function rethrowPaymentWriteConflict(error: unknown): never {
  if (
    isWriteConflict(error) ||
    (error instanceof Prisma.PrismaClientKnownRequestError &&
      (error.code === 'P2025' ||
        (error.code === 'P2010' && error.meta?.code === '40001')))
  ) {
    throw new ConflictException(
      'Ad sale payment changed concurrently. Reload the deal and retry.',
    );
  }
  throw error;
}

export const paymentInclude = {
  allocations: true,
  account: true,
  transaction: true,
  reversalTransaction: true,
} satisfies Prisma.TelegramAdSalePaymentInclude;

/** The same note mutation is used from Finance and Ad Sales, without repricing or reallocating. */
export async function updatePaymentNotes(
  tx: Prisma.TransactionClient,
  payment: PaymentVersion,
  note: string | null,
) {
  const notes = note?.trim() || null;
  try {
    const updated = await tx.telegramAdSalePayment.update({
      where: paymentVersionWhere(payment),
      data: { notes, updatedAt: nextPaymentVersion(payment) },
      include: paymentInclude,
    });
    if (payment.transactionId) {
      const transaction = await tx.transaction.update({
        where: {
          id: payment.transactionId,
          workspaceId: payment.workspaceId,
          deletedAt: null,
        },
        data: {
          description:
            notes || `Telegram ad sale payment ${payment.telegramAdSaleId}`,
        },
      });
      return { ...updated, transaction };
    }
    return updated;
  } catch (error) {
    rethrowPaymentWriteConflict(error);
  }
}

/** Reusing a key for a different financial intent is a conflict, never success.
 * A receipt may have been intentionally edited since creation; such a retry
 * must reload the existing receipt rather than overwrite or duplicate it. */
export function assertPaymentReplayMatches(
  payment: Prisma.TelegramAdSalePaymentGetPayload<{
    include: typeof paymentInclude;
  }>,
  saleId: string,
  dto: {
    accountId: string;
    amount: number;
    currency: string;
    paidAt: string;
    notes?: string | null;
    allocations: AllocationInput[];
  },
) {
  if (
    payment.status !== TelegramAdSalePaymentStatus.ACTIVE ||
    payment.telegramAdSaleId !== saleId ||
    payment.accountId !== dto.accountId ||
    !payment.amount.equals(dto.amount) ||
    payment.currency !== dto.currency ||
    payment.paidAt.getTime() !== new Date(dto.paidAt).getTime() ||
    payment.notes !== (dto.notes?.trim() || null) ||
    payment.allocations.length !== dto.allocations.length ||
    new Set(dto.allocations.map((item) => item.placementId)).size !==
      dto.allocations.length ||
    !dto.allocations.every((item) =>
      payment.allocations.some(
        (allocation) =>
          allocation.telegramAdSalePlacementId === item.placementId &&
          allocation.amount.equals(item.amount),
      ),
    )
  ) {
    throw new ConflictException(PAYMENT_KEY_TAKEN);
  }
}

/** Recheck the receiving account inside the same Serializable payment mutation.
 * The account currency editor uses the same isolation and checks payment relations. */
export async function verifyPaymentAccount(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  accountId: string,
  currency: string,
) {
  const account = await tx.account.findFirst({
    where: { id: accountId, workspaceId, isActive: true, currency },
    select: { id: true },
  });
  if (!account)
    throw new ConflictException('Payment account changed; reload and retry');
}

// Stored shares stay Decimal end to end; a JSON number cannot carry every stored digit.
type AllocationInput = {
  placementId: string;
  amount: number | Prisma.Decimal;
};

/**
 * Checkout's automatic split: each placement up to its price, in order. The
 * remainder is exact; a 20-digit one (100 - 4e-19 = 100) would over-allocate.
 */
export function splitPaymentAcrossPlacements(
  amount: Prisma.Decimal.Value,
  placements: Array<{ id: string; agreedPrice: Prisma.Decimal }>,
) {
  const allocations: Array<{ placementId: string; amount: Prisma.Decimal }> =
    [];
  for (const placement of placements) {
    const remaining = exactSum([
      amount,
      ...allocations.map((allocation) => allocation.amount.neg()),
    ]);
    const allocated = Prisma.Decimal.min(remaining, placement.agreedPrice);
    if (allocated.gt(0))
      allocations.push({ placementId: placement.id, amount: allocated });
  }
  return allocations;
}
type PlacementSummary = {
  id: string;
  telegramChannelId: string;
  status: string;
  publishedAt: Date | null;
};

export function fullyAllocatedChannel(
  amount: number | Prisma.Decimal,
  allocations: Array<{ placementId: string; amount: number | Prisma.Decimal }>,
  placements: PlacementSummary[],
) {
  if (
    !allocations.length ||
    !exactSum(allocations.map((allocation) => allocation.amount)).equals(amount)
  )
    return null;
  const allocatedIds = new Set(
    allocations.map((allocation) => allocation.placementId),
  );
  const allocatedPlacements = placements.filter((placement) =>
    allocatedIds.has(placement.id),
  );
  if (
    allocatedPlacements.length !== allocatedIds.size ||
    allocatedPlacements.some(
      (placement) =>
        !placement.publishedAt &&
        ['CANCELLED', 'MISSED'].includes(placement.status),
    )
  )
    return null;
  const channelIds = new Set(
    allocatedPlacements.map((placement) => placement.telegramChannelId),
  );
  return channelIds.size === 1
    ? (allocatedPlacements[0]?.telegramChannelId ?? null)
    : null;
}

type PaymentPlacement = PlacementSummary & {
  agreedPrice: Prisma.Decimal;
  currency: string;
  cancellation?: { owner: string } | null;
  paymentAllocations: {
    telegramAdSalePaymentId: string;
    amount: Prisma.Decimal;
    currency: string;
    payment: { status: string };
  }[];
};

/** An ad that will not go out takes no new money; what a payment already has on it may stay. */
function assertPlacementTakesMoney(
  placement: PaymentPlacement,
  amount: Prisma.Decimal.Value,
  paymentId?: string,
) {
  if (placement.publishedAt) return;
  const cancelled = placement.status === TelegramAdPlacementStatus.CANCELLED;
  if (!cancelled && !placement.cancellation) return;
  const own = placement.paymentAllocations.find(
    (existing) =>
      paymentId !== undefined && existing.telegramAdSalePaymentId === paymentId,
  );
  if (decimal(amount).lte(own?.amount ?? 0)) return;
  throw cancelled
    ? new BadRequestException(
        'A cancelled placement cannot take a payment. Reload the deal and choose another placement.',
      )
    : new ConflictException(
        'This placement is being cancelled, so it cannot take a payment. Finish the cancellation or try again in a few minutes.',
      );
}

/** Rejects amounts the money columns would round (see fitsMoneyColumn). */
export function assertFitsMoneyColumns(values: Iterable<Prisma.Decimal.Value>) {
  for (const value of values) {
    if (!fitsMoneyColumn(value)) {
      if (decimal(value).abs().gte(MONEY_INTEGER_LIMIT))
        throw new BadRequestException(
          'Amounts must be less than 1e35 in absolute value',
        );
      throw new BadRequestException(
        `Amounts can have at most ${MONEY_FRACTION_DIGITS} digits after the decimal point`,
      );
    }
  }
}

export function validatePaymentAllocations(
  amount: number | Prisma.Decimal,
  allocations: AllocationInput[],
  placements: PaymentPlacement[],
  isLegacyFreeSale: boolean,
  currency: string,
  paymentId?: string,
) {
  const placementsById = new Map(
    placements.map((placement) => [placement.id, placement]),
  );
  const seen = new Set<string>();
  for (const allocation of allocations) {
    const placement = placementsById.get(allocation.placementId);
    if (
      !placement ||
      seen.has(placement.id) ||
      !decimal(allocation.amount).isFinite() ||
      decimal(allocation.amount).lt(0)
    ) {
      throw new BadRequestException(
        'One or more allocations refer to invalid placements or amounts',
      );
    }
    if (
      placement.currency !== currency ||
      placement.paymentAllocations.some(
        (existing) =>
          existing.telegramAdSalePaymentId !== paymentId &&
          existing.payment.status === TelegramAdSalePaymentStatus.ACTIVE &&
          existing.currency !== currency,
      )
    ) {
      throw new BadRequestException(
        'Allocation currency must match the placement settlement currency; implicit conversion is not supported',
      );
    }
    seen.add(placement.id);
    assertPlacementTakesMoney(placement, allocation.amount, paymentId);
    const others = placement.paymentAllocations
      .filter(
        (existing) =>
          existing.telegramAdSalePaymentId !== paymentId &&
          existing.payment.status !== TelegramAdSalePaymentStatus.VOIDED,
      )
      .map((existing) => existing.amount);
    if (
      !isLegacyFreeSale &&
      exactSum([...others, allocation.amount]).gt(placement.agreedPrice)
    ) {
      throw new BadRequestException('Allocation exceeds placement agreedPrice');
    }
  }
  // Limits hold for what is stored only if nothing is rounded on the way in.
  assertFitsMoneyColumns([
    amount,
    ...allocations.map((allocation) => allocation.amount),
  ]);
  if (exactSum(allocations.map((allocation) => allocation.amount)).gt(amount)) {
    throw new BadRequestException(
      'Allocation total cannot exceed payment amount',
    );
  }
}

export async function loadPaymentPlacements(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  saleId: string,
) {
  return tx.telegramAdSalePlacement.findMany({
    where: { workspaceId, telegramAdSaleId: saleId },
    select: {
      id: true,
      telegramChannelId: true,
      status: true,
      publishedAt: true,
      agreedPrice: true,
      currency: true,
      cancellation: { select: { owner: true } },
      paymentAllocations: {
        where: {
          workspaceId,
          payment: { workspaceId, telegramAdSaleId: saleId },
        },
        select: {
          telegramAdSalePaymentId: true,
          amount: true,
          currency: true,
          payment: { select: { status: true } },
        },
      },
    },
  });
}

/** On funded placements reject currency changes and reductions below active allocated cash. */
export async function assertPlacementFinancialEdit(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  saleId: string,
  placementId: string,
  currentCurrency: string,
  nextCurrency: string,
  nextPrice: Prisma.Decimal,
  validatePrice: boolean,
) {
  const allocations = await tx.telegramAdSalePaymentAllocation.findMany({
    where: {
      workspaceId,
      telegramAdSalePlacementId: placementId,
      payment: {
        workspaceId,
        telegramAdSaleId: saleId,
        status: TelegramAdSalePaymentStatus.ACTIVE,
      },
      amount: { gt: 0 },
    },
    select: { amount: true, currency: true },
  });
  if (!allocations.length) return;
  if (
    currentCurrency !== nextCurrency ||
    allocations.some((allocation) => allocation.currency !== currentCurrency)
  ) {
    throw new BadRequestException(
      'Cannot change the currency of a funded placement; resolve its active payments first',
    );
  }
  if (
    validatePrice &&
    exactSum(allocations.map((allocation) => allocation.amount)).gt(nextPrice)
  ) {
    throw new BadRequestException(
      'Agreed placement price cannot be lower than active payment allocations',
    );
  }
}
