import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { FinanceSharedExpenseInputDto } from '@consumer-finance/api/obligations/finance-obligation.dto';
import { financeObligationDate } from '@consumer-finance/api/obligations/finance-obligation-date';
import { financeDebtSelect, financeDebtView } from '@consumer-finance/api/obligations/finance-obligation-view';
import { financeTransactionSelect, financeTransactionView } from './finance-transaction-view';
import { normalizeFinanceMerchant } from './finance-merchant-mapping';
import { assertFinanceTransactionMutable } from './finance-generated-transaction-policy';

export async function convertFinanceExpense(
  tx: Prisma.TransactionClient, profileId: string, id: string,
  input: FinanceSharedExpenseInputDto, ownShare: string, timezone: string,
) {
  // The caller holds the same transaction row lock as ordinary edits/deletion.
  const existing = await tx.financeTransaction.findFirst({
    where: { id, profileId, deletedAt: null },
    select: {
      ...financeTransactionSelect,
      debtSettlement: { select: { id: true } },
      debtSettlementReceipt: { select: { id: true, debtId: true } },
      recurringPaymentOccurrence: { select: { id: true, recurringPaymentId: true } },
      investmentCashFlow: { select: { id: true } },
      originatedDebts: { select: financeDebtSelect },
      debtGrowths: { select: { id: true }, take: 1 },
    },
  });
  if (!existing) throw new NotFoundException('Finance transaction not found');
  if (existing.accountId !== input.accountId || !existing.amount.equals(input.amount) ||
      existing.occurredAt.getTime() !== new Date(input.occurredAt).getTime())
    throw new ConflictException('Expense amount, account or date changed');
  if (existing.type !== 'EXPENSE' || existing.purpose !== 'ORDINARY' || existing.items.length)
    throw new BadRequestException('Only ordinary expenses without item splits can be shared');
  const description = input.description === undefined ? existing.description : input.description.trim() || null;
  const categoryId = input.categoryId === undefined ? existing.categoryId : input.categoryId || null;
  const necessity = input.necessity ?? existing.necessity;
  if (existing.originatedDebts.length) {
    const expected = input.participants.map((p) => JSON.stringify([
      p.name.trim(), new Prisma.Decimal(p.amount).toString(),
      financeObligationDate(p.dueDate, timezone).toISOString(),
    ])).sort();
    const actual = existing.originatedDebts.map((d) => JSON.stringify([
      d.name, d.amount.toString(), d.dueAt.toISOString(),
    ])).sort();
    if (existing.debtSettlement || existing.debtSettlementReceipt || existing.recurringPaymentOccurrence ||
        existing.investmentCashFlow || existing.debtGrowths.length ||
        categoryId !== existing.categoryId || description !== existing.description || necessity !== existing.necessity ||
        !existing.economicAmount.equals(ownShare) || JSON.stringify(expected) !== JSON.stringify(actual) ||
        existing.originatedDebts.some((d) => d.direction !== 'OWED_TO_ME' || d.status !== 'OPEN' ||
          d.accountId !== existing.accountId || d.currency !== existing.currency || d.note !== description || d.settlementReceipts.length))
      throw new ConflictException('Expense was already shared with different details');
    return { transaction: financeTransactionView(existing), debts: existing.originatedDebts.map((d) => financeDebtView(d, timezone)), description };
  }
  assertFinanceTransactionMutable(existing);
  if (categoryId && categoryId !== existing.categoryId) {
    const category = await tx.financeCategory.findFirst({ where: { id: categoryId, profileId, archivedAt: null }, select: { type: true } });
    if (!category) throw new NotFoundException('Finance category not found');
    if (category.type !== 'EXPENSE') throw new BadRequestException('Category type does not match transaction type');
  }
  const economicAmount = new Prisma.Decimal(ownShare);
  const updated = await tx.financeTransaction.update({
    where: { id },
    data: {
      categoryId, description, necessity, economicAmount,
      merchantNormalized: existing.merchantDisplay || description
        ? normalizeFinanceMerchant(existing.merchantDisplay || description || '') : null,
      economicAmountInValuationCurrency: existing.exchangeRateToValuation === null
        ? null : economicAmount.mul(existing.exchangeRateToValuation),
    },
    select: financeTransactionSelect,
  });
  return { transaction: financeTransactionView(updated), debts: null, description };
}
