/** Normalize a complete positive decimal while preserving its precision. */
export function normalizePositiveFinanceAmount(value: string): string | null {
  const amount = value.replace(",", ".");
  return /^\+?(?:\d+|\d*\.\d+)$/.test(amount) && /[1-9]/.test(amount)
    ? amount
    : null;
}
