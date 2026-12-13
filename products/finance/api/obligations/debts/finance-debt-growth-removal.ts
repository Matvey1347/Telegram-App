import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

const ExactDecimal = Prisma.Decimal.clone({ precision: 65 });

export async function removeFinanceDebtAndAllocations(
  tx: Prisma.TransactionClient,
  profileId: string,
  id: string,
  refreshReminder: (debtId: string) => Promise<void>,
) {
  const debt = await tx.financeDebt.findFirst({
    where: { id, profileId },
    select: {
      id: true,
      originTransactionId: true,
      settlementTransactionId: true,
      version: true,
      amount: true,
      settlementReceipts: { select: { id: true }, take: 1 },
      growths: { select: { transactionId: true, amount: true } },
      originTransaction: {
        select: { debtGrowths: { select: { id: true }, take: 1 } },
      },
    },
  });
  if (!debt) throw new NotFoundException('Finance debt not found');
  if (debt.settlementReceipts?.length)
    throw new ConflictException(
      'Debt with settlement history cannot be deleted',
    );

  const otherOriginatedDebts = debt.originTransactionId
    ? await tx.financeDebt.count({
        where: {
          originTransactionId: debt.originTransactionId,
          id: { not: debt.id },
        },
      })
    : 0;
  const { growths } = debt;
  for (const growth of growths)
    await restoreFinanceExpenseShare(
      tx,
      profileId,
      growth.transactionId,
      growth.amount,
    );
  if (growths.length)
    await tx.financeDebtGrowth.deleteMany({ where: { profileId, debtId: id } });

  const removed = await tx.financeDebt.deleteMany({
    where: {
      id,
      profileId,
      version: debt.version,
      growths: { none: {} },
    },
  });
  if (removed.count !== 1)
    throw new ConflictException('Finance debt changed concurrently');

  const originId = debt.originTransactionId;
  const originHasGrowths = debt.originTransaction?.debtGrowths.length;
  if (
    originId &&
    (originHasGrowths || (growths.length && otherOriginatedDebts))
  ) {
    if (otherOriginatedDebts === 0) {
      await removeFinanceGrowthExpense(
        tx,
        profileId,
        originId,
        refreshReminder,
      );
    } else {
      const principal = growths.reduce(
        (remaining, growth) => remaining.minus(growth.amount),
        new ExactDecimal(debt.amount.toString()),
      );
      await restoreFinanceExpenseShare(tx, profileId, originId, principal);
    }
  }

  const transactionIds = [
    debt.settlementTransactionId,
    otherOriginatedDebts === 0 && !originHasGrowths ? originId : null,
  ].filter((transactionId): transactionId is string => Boolean(transactionId));
  if (transactionIds.length) {
    const removedTransactions = await tx.financeTransaction.updateMany({
      where: {
        id: { in: transactionIds },
        profileId,
        deletedAt: null,
        debtGrowths: { none: {} },
      },
      data: { deletedAt: new Date() },
    });
    if (removedTransactions.count !== transactionIds.length)
      throw new ConflictException(
        'Debt transaction is missing or has linked growth',
      );
  }
}

async function restoreFinanceExpenseShare(
  tx: Prisma.TransactionClient,
  profileId: string,
  transactionId: string,
  amount: Prisma.Decimal,
) {
  const updated = await tx.$executeRaw`
    UPDATE "FinanceTransaction"
    SET "economicAmount" = "economicAmount" + ${amount},
        "economicAmountInValuationCurrency" =
          ("economicAmount" + ${amount}) * "exchangeRateToValuation",
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE "id" = ${transactionId} AND "profileId" = ${profileId}
      AND "type" = 'EXPENSE' AND "purpose" = 'ORDINARY' AND "deletedAt" IS NULL
      AND ${amount} > 0 AND "economicAmount" + ${amount} <= "amount"
  `;
  if (updated !== 1)
    throw new ConflictException('Shared expense allocation is inconsistent');
}

export async function removeFinanceGrowthExpense(
  tx: Prisma.TransactionClient,
  profileId: string,
  transactionId: string,
  refreshReminder: (debtId: string) => Promise<void>,
  linkedDebtId?: string,
) {
  const growths = await tx.financeDebtGrowth.findMany({
    where: { profileId, transactionId },
    select: { debtId: true, amount: true },
    orderBy: { debtId: 'asc' },
  });
  if (linkedDebtId && !growths.some(({ debtId }) => debtId === linkedDebtId))
    throw new NotFoundException('Shared expense is not linked to this debt');
  for (const { debtId, amount } of growths) {
    const updated = await tx.financeDebt.updateMany({
      where: {
        id: debtId,
        profileId,
        status: 'OPEN',
        amount: { gt: amount },
        settlementReceipts: { none: {} },
      },
      data: { amount: { decrement: amount }, version: { increment: 1 } },
    });
    if (updated.count !== 1)
      throw new ConflictException('Shared expense growth cannot be reversed');
    await refreshReminder(debtId);
  }
  await tx.financeDebtGrowth.deleteMany({
    where: { profileId, transactionId },
  });
  // A ledger undo cannot restore the removed allocations or their debt balances.
  const removed = await tx.financeTransaction.deleteMany({
    where: {
      id: transactionId,
      profileId,
      deletedAt: null,
      type: 'EXPENSE',
      purpose: 'ORDINARY',
      originatedDebts: { none: {} },
      debtSettlement: { is: null },
      debtSettlementReceipt: { is: null },
      recurringPaymentOccurrence: { is: null },
      investmentCashFlow: { is: null },
    },
  });
  if (removed.count !== 1)
    throw new ConflictException('Linked shared expense cannot be removed');
}
