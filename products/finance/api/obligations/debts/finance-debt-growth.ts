import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { financeDebtSelect } from '@consumer-finance/api/obligations/finance-obligation-view';

/**
 * Adds one shared-expense share to an open debt owed to the user.
 * The caller owns the transaction and the pending reminder.
 */
export async function growFinanceReceivable(
  tx: Prisma.TransactionClient,
  profileId: string,
  id: string,
  share: Prisma.Decimal,
  currency: string,
) {
  const existing = await tx.financeDebt.findFirst({
    where: { id, profileId },
    select: financeDebtSelect,
  });
  if (!existing) throw new NotFoundException('Finance debt not found');
  if (existing.status !== 'OPEN' || existing.direction !== 'OWED_TO_ME')
    throw new ConflictException(
      'Only an open debt owed to you can grow from a shared expense',
    );
  // Settlement receipts chain balanceBefore/balanceAfter down to the current
  // balance; growing the balance would break that chain and the export.
  if (existing.settlementReceipts?.length)
    throw new ConflictException(
      'Debt with settlement history cannot grow from a shared expense',
    );
  if (existing.currency !== currency)
    throw new BadRequestException(
      'Shared expense account currency must match debt currency',
    );
  const claimed = await tx.financeDebt.updateMany({
    where: { id, profileId, status: 'OPEN', version: existing.version },
    data: { amount: { increment: share }, version: { increment: 1 } },
  });
  if (claimed.count !== 1)
    throw new ConflictException('Finance debt changed concurrently');
  return tx.financeDebt.findUniqueOrThrow({
    where: { id },
    select: financeDebtSelect,
  });
}
