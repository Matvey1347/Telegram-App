import { Prisma } from '@prisma/client';

/** Money is agreed and paid in cents; finer digits are noise left by currency and price splitting. */
const cents = (value: Prisma.Decimal) => value.toDecimalPlaces(2);
const ZERO = new Prisma.Decimal(0);

/**
 * Whether a deal still waits for money. A recorded payment is what the deal really brought, so one
 * payment settles a placement deal even when it is lower than the agreed price. Only a deal paid
 * per request ("LEADS") is paid in parts and keeps its rest.
 */
export function settleSale({ dealKind, paid, agreed }: {
  dealKind?: string | null;
  paid: Prisma.Decimal;
  agreed: Prisma.Decimal;
}) {
  const rest = cents(agreed).sub(cents(paid));
  const inParts = dealKind === 'LEADS';
  const outstanding = rest.gt(0) && (inParts || !paid.gt(0)) ? rest : ZERO;
  const overpaid = rest.lt(0) ? rest.neg() : ZERO;
  const status = !paid.gt(0) ? ('UNPAID' as const)
    : overpaid.gt(0) ? ('OVERPAID' as const)
      : outstanding.gt(0) ? ('PARTIALLY_PAID' as const) : ('PAID' as const);
  return { status, outstanding, overpaid };
}
