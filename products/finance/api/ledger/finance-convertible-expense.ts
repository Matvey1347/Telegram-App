import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { assertFinanceTransactionMutable } from './finance-generated-transaction-policy';

export async function findConvertibleFinanceExpense(
  tx: Prisma.TransactionClient,
  profileId: string,
  id: string,
) {
  const existing = await tx.financeTransaction.findFirst({
    where: { id, profileId, deletedAt: null },
    select: {
      id: true, accountId: true, categoryId: true, merchantDisplay: true,
      type: true, purpose: true,
      debtSettlement: { select: { id: true } },
      debtSettlementReceipt: { select: { id: true } },
      recurringPaymentOccurrence: { select: { id: true } },
      investmentCashFlow: { select: { id: true } },
      originatedDebts: { select: { id: true }, take: 1 },
      debtGrowths: { select: { id: true }, take: 1 },
      items: { select: { id: true }, take: 1 },
    },
  });
  if (!existing) throw new NotFoundException('Finance transaction not found');
  assertFinanceTransactionMutable(existing);
  if (existing.type !== 'EXPENSE' || existing.purpose !== 'ORDINARY' || existing.items.length)
    throw new BadRequestException('Only ordinary expenses without item splits can be shared');
  return existing;
}
