import type { Prisma } from '@prisma/client';
import type { DisplayMoney } from '@telegram-system/shared';

type PricedSale = {
  externalAgreedAmount: Prisma.Decimal | null;
  placements: { id: string; status: string; agreedPrice: Prisma.Decimal }[];
};

/**
 * A deal agreed only as one sum leaves every placement price at zero. Its live
 * placements then share the displayed sum equally, to the cent, so that tiles at
 * different times neither hide the money nor repeat the whole deal.
 */
export function wholeDealShares(
  sale: PricedSale,
  deal: DisplayMoney | undefined,
): Map<string, DisplayMoney> {
  if (
    !deal ||
    !sale.externalAgreedAmount?.isPositive() ||
    sale.externalAgreedAmount.isZero() ||
    !sale.placements.every((item) => item.agreedPrice.isZero())
  )
    return new Map();
  const ids = sale.placements
    .filter((item) => item.status !== 'CANCELLED')
    .map((item) => item.id)
    .sort();
  const cents = Math.round(Number(deal.amount) * 100);
  const base = Math.floor(cents / ids.length);
  const extra = cents - base * ids.length;
  return new Map(
    ids.map((id, index) => [
      id,
      { ...deal, amount: String((base + (index < extra ? 1 : 0)) / 100) },
    ]),
  );
}
