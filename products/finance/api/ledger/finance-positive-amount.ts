import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/**
 * The one guard for "this money amount must be greater than zero".
 * decimal.js reports zero as positive, so `isPositive()` cannot be the check.
 */
export function financePositiveAmount(
  value: string | Prisma.Decimal,
  message: string,
) {
  let amount: Prisma.Decimal;
  try {
    amount = new Prisma.Decimal(value);
  } catch {
    throw new BadRequestException(message);
  }
  if (!amount.isFinite() || amount.lte(0))
    throw new BadRequestException(message);
  return amount;
}
