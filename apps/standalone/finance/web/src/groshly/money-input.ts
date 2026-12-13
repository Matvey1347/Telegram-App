/** Parse a complete Groshly amount using the input's two-decimal precision. */
export function parseMoneyInput(
  value: string | number,
  allowNegative = false,
): number {
  const text = String(value).replace(",", ".");
  if (!/^-?(?:\d+|\d*\.\d{1,2})$/.test(text)) return NaN;

  const amount = Number(text);
  if (Math.abs(amount) > 1e12 || (!allowNegative && text.startsWith("-"))) {
    return NaN;
  }
  return amount;
}
