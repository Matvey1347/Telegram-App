import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

type GeneratedTransactionLinks = {
  debtSettlement: { id: string } | null;
  debtSettlementReceipt?: { id: string } | null;
  recurringPaymentOccurrence: { id: string } | null;
  investmentCashFlow: { id: string } | null;
  originatedDebts?: Array<{ id: string }>;
  debtGrowths?: Array<{ id: string }>;
  refundOfId?: string | null;
  refunds?: Array<{ id: string }>;
};

export function assertFinanceTransactionMutable(
  transaction: GeneratedTransactionLinks,
) {
  if (
    transaction.debtSettlement ||
    transaction.debtSettlementReceipt ||
    transaction.recurringPaymentOccurrence ||
    transaction.investmentCashFlow ||
    transaction.originatedDebts?.length ||
    transaction.debtGrowths?.length ||
    transaction.refundOfId || transaction.refunds?.length
  )
    throw new ConflictException(
      'Generated finance transactions must be changed through their source record',
    );
}

export async function assertFinanceTransactionRemoved(
  prisma: Pick<Prisma.TransactionClient, 'financeTransaction'>,
  profileId: string,
  id: string,
  removedCount: number,
) {
  if (removedCount) return;
  const transaction = await prisma.financeTransaction.findFirst({
    where: { id, profileId, deletedAt: null },
    select: {
      debtSettlement: { select: { id: true } },
      debtSettlementReceipt: { select: { id: true } },
      recurringPaymentOccurrence: { select: { id: true } },
      investmentCashFlow: { select: { id: true } },
      originatedDebts: { select: { id: true }, take: 1 },
      debtGrowths: { select: { id: true }, take: 1 },
      refundOfId: true,
      refunds: { select: { id: true }, take: 1 },
    },
  });
  if (transaction) assertFinanceTransactionMutable(transaction);
  throw new NotFoundException('Finance transaction not found');
}
