import { BadRequestException } from '@nestjs/common';
import { FinanceTransactionPurpose, Prisma } from '@prisma/client';
import type { CreateFinanceTransactionDto } from '@consumer-finance/api/http/finance.dto';

export function assertFinancePurposeDirection(
  purpose: FinanceTransactionPurpose,
  type: CreateFinanceTransactionDto['type'],
  categoryId?: string,
) {
  const expectedType =
    purpose === FinanceTransactionPurpose.REIMBURSEMENT ||
    purpose === FinanceTransactionPurpose.PASS_THROUGH ||
    purpose === FinanceTransactionPurpose.INVESTMENT_RETURN
      ? 'INCOME'
      : purpose === FinanceTransactionPurpose.DEBT_REPAYMENT ||
          purpose === FinanceTransactionPurpose.INVESTMENT_CONTRIBUTION
        ? 'EXPENSE'
        : type;
  if (type !== expectedType)
    throw new BadRequestException(
      'Transaction purpose does not match transaction type',
    );
  if (purpose !== FinanceTransactionPurpose.ORDINARY && categoryId)
    throw new BadRequestException(
      'Balance-only transactions cannot use an income or expense category',
    );
}

export function resolveFinanceEconomicAmount(
  amount: Prisma.Decimal,
  value: string | undefined,
  purpose: FinanceTransactionPurpose,
) {
  if (purpose !== FinanceTransactionPurpose.ORDINARY) {
    if (value !== undefined && !new Prisma.Decimal(value).isZero())
      throw new BadRequestException(
        'Balance-only transactions cannot have an economic amount',
      );
    return new Prisma.Decimal(0);
  }
  const economicAmount =
    value === undefined ? amount : new Prisma.Decimal(value || '');
  if (
    !economicAmount.isFinite() ||
    economicAmount.isNegative() ||
    economicAmount.gt(amount)
  )
    throw new BadRequestException(
      'Economic amount must be between zero and the cash amount',
    );
  return economicAmount;
}
