import { Prisma } from '@prisma/client';

/**
 * Equivalent of a native amount in the workspace primary currency. Multiplies
 * in Decimal and returns a Decimal so a float never reaches Prisma; convert to
 * number only at the numeric API contract.
 */
export function primaryEquivalent(
  amount: Prisma.Decimal.Value,
  rateToPrimary: Prisma.Decimal.Value,
): Prisma.Decimal {
  return new Prisma.Decimal(amount).mul(rateToPrimary);
}
