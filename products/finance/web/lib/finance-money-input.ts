/** Normalize an input draft while allowing incomplete amounts before submission. */
export function normalizeFinanceMoneyInput(value: string) {
  return value.replace(/\s/g, "").replace(/,/g, ".");
}

/** Normalize a complete signed decimal while preserving its precision. */
export function normalizeFinanceDecimal(value: string): string | null {
  const amount = value.replace(",", ".");
  return /^[+-]?(?:\d+|\d*\.\d+)$/.test(amount) ? amount : null;
}

/** Normalize a complete positive decimal while preserving its precision. */
export function normalizePositiveFinanceAmount(value: string): string | null {
  const amount = normalizeFinanceDecimal(value);
  return amount && !amount.startsWith("-") && /[1-9]/.test(amount)
    ? amount
    : null;
}
