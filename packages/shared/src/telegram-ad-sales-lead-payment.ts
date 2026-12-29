import { allocateTelegramAdSalesTotalPrice } from "./telegram-ad-sales-price-allocation";

/** `null` or a Prisma decimal, a string or a number: anything `Number` reads. */
type LeadsPlan = { id: string; leadUnitPrice?: unknown; leadCount?: number | null };

/**
 * Splits one amount over leads deals to the cent: by the agreed price × count when every
 * deal has them, otherwise evenly. The payment window and the server share it, so the
 * recorded parts are the ones the user saw.
 */
export function splitLeadsPayment(total: number, deals: LeadsPlan[]): Record<string, number> {
  const planned = deals.map((deal) => ({
    key: deal.id,
    weight: Math.round(Number(deal.leadUnitPrice ?? 0) * 100) * (deal.leadCount ?? 0),
  })).sort((left, right) => (left.key < right.key ? -1 : 1));
  const byPlan = planned.every((deal) => deal.weight > 0);
  const shares = allocateTelegramAdSalesTotalPrice(
    total,
    byPlan ? planned : planned.map(({ key }) => ({ key })),
  );
  return Object.fromEntries(shares.map((share) => [share.key, share.amount]));
}
