import { Prisma } from '@prisma/client';

export function decimal(value: Prisma.Decimal.Value) {
  return new Prisma.Decimal(value);
}

// Enough digits to add any stored amounts without rounding (JSON numbers span about 640 digits).
const ExactDecimal = Prisma.Decimal.clone({ precision: 1000 });

/**
 * The exact total of allocation amounts. A 20-digit running sum depends on the
 * order rows arrive in, so limits on allocation totals compare this instead.
 */
export function exactSum(values: Iterable<Prisma.Decimal.Value>) {
  let total = new ExactDecimal(0);
  for (const value of values) total = total.plus(value);
  return new Prisma.Decimal(total);
}

export function decimalOrNull(
  value: Prisma.Decimal.Value | null | undefined,
): Prisma.Decimal | null {
  return value == null ? null : decimal(value);
}

export function decimalToString(
  value: Prisma.Decimal.Value | null | undefined,
) {
  return value == null ? null : decimal(value).toFixed();
}
