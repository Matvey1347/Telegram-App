import { BadRequestException } from '@nestjs/common';
import { FinanceTransactionPurpose } from '@prisma/client';
import { PrismaService } from '@api/prisma/prisma.service';
import { FINANCE_UNDO_TTL_MS } from '@consumer-finance/api/catalog/finance-defaults';
import { lockFinancePreferencesAgainstImport } from '@consumer-finance/api/portability/finance-portability-settlements';
import { financeTransactionSelect, financeTransactionView } from '@consumer-finance/api/ledger/finance-transaction-view';

export function undoFinanceTransaction(prisma: PrismaService, profileId: string, id: string) {
  return prisma.$transaction(async (tx) => {
    await lockFinancePreferencesAgainstImport(tx, profileId);
    const investment = await tx.financeTransaction.findFirst({
      where: { id, profileId },
      select: { purpose: true },
    });
    if (investment?.purpose === FinanceTransactionPurpose.INVESTMENT_CONTRIBUTION ||
        investment?.purpose === FinanceTransactionPurpose.INVESTMENT_RETURN)
      throw new BadRequestException('Investment cash flows cannot be restored through transaction undo');
    const cutoff = new Date(Date.now() - FINANCE_UNDO_TTL_MS);
    const result = await tx.financeTransaction.updateMany({
      where: { id, profileId, deletedAt: { gte: cutoff } },
      data: { deletedAt: null },
    });
    const restored = await tx.financeTransaction.findFirst({
      where: { id, profileId },
      select: financeTransactionSelect,
    });
    if (result.count && restored)
      return { undone: true, duplicate: false, transaction: financeTransactionView(restored) };
    if (restored?.deletedAt === null)
      return { undone: true, duplicate: true, transaction: financeTransactionView(restored) };
    throw new BadRequestException('Undo window has expired or transaction does not exist');
  });
}
