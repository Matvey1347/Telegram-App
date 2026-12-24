import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { splitConsumerFinanceSharedExpense } from '@telegram-system/shared';

/**
 * Derives the payer's own share of a shared expense with the exact shared
 * formula. The client's own share is never used as an amount: it is only a
 * cross-check. An older cached form sends binary-float noise
 * (333.34000000000003, 5e-17), which passes; a real difference fails.
 */
export function financeSharedExpenseOwnShare(input: {
  amount: string;
  ownShare?: string | null;
  participants: ReadonlyArray<{ amount: string }>;
}) {
  const split = splitConsumerFinanceSharedExpense(
    input.amount,
    input.participants.map((participant) => participant.amount),
  );
  if (!split)
    throw new BadRequestException(
      'Paid amount and participant debts must be positive amounts within the payment',
    );
  if (
    input.ownShare != null &&
    !sameWithinFloatNoise(input.ownShare, split.ownShare, input.amount)
  )
    throw new BadRequestException(
      'Own share and participant debts must equal the paid amount',
    );
  return split.ownShare;
}

function sameWithinFloatNoise(claimed: string, exact: string, paid: string) {
  try {
    return new Prisma.Decimal(claimed)
      .minus(exact)
      .abs()
      .lte(new Prisma.Decimal(paid).mul('1e-12'));
  } catch {
    return false;
  }
}
