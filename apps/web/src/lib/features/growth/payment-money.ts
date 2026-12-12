// Exact decimals for deal payment allocations, mirroring the server.
//
// Amounts travel as JSON numbers. The server builds `new Prisma.Decimal(number)`,
// which keeps the number's shortest decimal form exactly, and compares totals
// summed exactly (in any order). Values here are BigInts scaled by 10^340, so
// even the smallest double (5e-324) is exact.
const FRACTION_DIGITS = 340;
const SCALE = BigInt(10) ** BigInt(FRACTION_DIGITS);

export const ZERO = BigInt(0);
const TEN = BigInt(10);
// Money columns are DECIMAL(65,30): the server rejects finer values rather than round them.
const COLUMN_UNIT = TEN ** BigInt(FRACTION_DIGITS - 30);

export const min = (a: bigint, b: bigint) => (a < b ? a : b);
export const max = (a: bigint, b: bigint) => (a > b ? a : b);
export const sum = (values: bigint[]) => values.reduce((total, value) => total + value, ZERO);
const digitCount = (value: bigint) => (value > ZERO ? value.toString().length : 0);

type Money = string | number | null | undefined;

/**
 * The exact value of a decimal string from the API (full precision, e.g.
 * 1433.33333333333333), or of a number as the server reads it from JSON (its
 * shortest form). Negative or malformed input reads as zero.
 */
export function dec(value: Money): bigint {
  const source = typeof value === "number" ? String(value) : (value ?? "").trim();
  const match = /^\+?(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(source);
  if (!match || !(match[1] || match[2])) return ZERO;
  const [, whole = "", fraction = "", exponent = "0"] = match;
  const shift = FRACTION_DIGITS + Number(exponent) - fraction.length;
  const digits = BigInt(whole + fraction || "0");
  return shift >= 0 ? digits * TEN ** BigInt(shift) : digits / TEN ** BigInt(-shift);
}

/** What the server reads when this value is sent as a JSON number (drafts and payload values). */
export function sent(value: Money): bigint {
  const parsed = Number(value ?? 0);
  return dec(Number.isFinite(parsed) ? parsed : 0);
}

/**
 * What the server keeps when a payment edit resends a value it stores: the
 * stored Decimal if the number sent echoes it (100 for 99.9999999999999999996),
 * otherwise the number sent.
 */
export function kept(stored: Money, draft: Money): bigint {
  return stored != null && sent(draft) === sent(stored) ? dec(stored) : sent(draft);
}

export function text(value: bigint): string {
  const whole = value / SCALE;
  const fraction = (value % SCALE).toString().padStart(FRACTION_DIGITS, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

/** True when the server stores the value as sent: at most 30 digits after the decimal point. */
export const fitsMoneyColumn = (value: bigint) => value % COLUMN_UNIT === ZERO;

/** True when the value reaches the server unchanged as a JSON number. */
export const survivesJson = (value: bigint) => dec(Number(text(value))) === value;

/**
 * The value itself, or the largest value below it, cut to at most 30 decimal
 * places and fewer significant digits, that survives JSON and fits the column.
 */
export function jsonSafeBelow(exact: bigint): bigint {
  const value = exact - (exact % COLUMN_UNIT);
  // A JSON number carries any 15 significant digits exactly.
  for (let digits = 17; digits > 0; digits--) {
    const unit = TEN ** BigInt(Math.max(0, digitCount(value) - digits));
    const cut = value - (value % unit);
    if (survivesJson(cut)) return cut;
  }
  return ZERO;
}
