/** Splits an expense equally between categories in whole cents; the remainder
 * cents go to the first categories so the parts always add up to the total. */
export function splitAmountEqually(
  amount: string | number,
  categoryIds: string[],
): { categoryId: string; amount: string }[] {
  const ids = [...new Set(categoryIds.filter(Boolean))];
  const cents = Math.round(Number(amount) * 100);
  if (!ids.length || !Number.isFinite(cents) || cents <= 0) return [];
  const base = Math.floor(cents / ids.length);
  const remainder = cents - base * ids.length;
  return ids.map((categoryId, index) => ({
    categoryId,
    amount: ((base + (index < remainder ? 1 : 0)) / 100).toFixed(2),
  }));
}
