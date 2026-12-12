/**
 * Plain decimals that DECIMAL(65,30) stores without rounding. A leading "+"
 * and a bare leading dot (".5") are accepted like the API number validator;
 * surrounding spaces are not, also like that validator.
 */
const DECIMAL = /^\+?(?=\.?\d)(\d{0,35})(?:\.(\d{1,30}))?$/u;

export type ConsumerFinanceSharedExpenseSplit = {
  /** Part of the payment that stays the payer's own expense; may be "0". */
  ownShare: string;
  /** Sum of the other people's shares: the part that becomes debts. */
  lent: string;
};

/**
 * The single formula for a Consumer Finance shared expense:
 * own share = paid amount - sum of the other people's shares.
 *
 * The API derives the expense share from it and the web form validates with
 * it. It works on scaled integers, so a binary float never decides whether a
 * split adds up. Returns null when the paid amount or any share is not a
 * positive decimal, or when the shares exceed the payment.
 */
export function splitConsumerFinanceSharedExpense(
  amount: string,
  shares: readonly string[],
): ConsumerFinanceSharedExpenseSplit | null {
  const parts = [amount, ...shares].map((value) => DECIMAL.exec(value));
  if (parts.some((part) => !part)) return null;
  const scale = Math.max(...parts.map((part) => part?.[2]?.length ?? 0));
  const [total, ...units] = parts.map((part) =>
    BigInt(`${part?.[1]}${(part?.[2] ?? "").padEnd(scale, "0")}`),
  );
  const zero = BigInt(0);
  const lent = units.reduce((sum, value) => sum + value, zero);
  if (total <= zero || units.some((value) => value <= zero) || lent > total)
    return null;
  const text = (value: bigint) => {
    const digits = value.toString().padStart(scale + 1, "0");
    const whole = digits.slice(0, digits.length - scale);
    const fraction = scale ? digits.slice(-scale).replace(/0+$/u, "") : "";
    return fraction ? `${whole}.${fraction}` : whole;
  };
  return { ownShare: text(total - lent), lent: text(lent) };
}
