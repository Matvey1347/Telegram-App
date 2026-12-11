import { toNumber } from "@/lib/features/growth/telegram-ad-sales";

// Exact decimals for deal payment allocations, mirroring the server.
//
// Amounts travel as JSON numbers. The server builds `new Prisma.Decimal(number)`,
// which keeps the number's shortest decimal form exactly, and then adds with
// decimal.js defaults: 20 significant digits, ROUND_HALF_UP. Values here are
// BigInts scaled by 10^340, so even the smallest double (5e-324) is exact.
const FRACTION_DIGITS = 340;
const SCALE = BigInt(10) ** BigInt(FRACTION_DIGITS);
const PRECISION = 20;

export const ZERO = BigInt(0);
const TWO = BigInt(2);
const TEN = BigInt(10);

export const min = (a: bigint, b: bigint) => (a < b ? a : b);
export const max = (a: bigint, b: bigint) => (a > b ? a : b);
const digitCount = (value: bigint) => (value > ZERO ? value.toString().length : 0);

/**
 * The exact value of a decimal string from the API (full precision, e.g.
 * 1433.33333333333333), or of a number as the server reads it from JSON (its
 * shortest form). Negative or malformed input reads as zero.
 */
export function dec(value: string | number | null | undefined): bigint {
  const source = typeof value === "number" ? String(value) : (value ?? "").trim();
  const match = /^\+?(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(source);
  if (!match || !(match[1] || match[2])) return ZERO;
  const [, whole = "", fraction = "", exponent = "0"] = match;
  const shift = FRACTION_DIGITS + Number(exponent) - fraction.length;
  const digits = BigInt(whole + fraction || "0");
  return shift >= 0 ? digits * TEN ** BigInt(shift) : digits / TEN ** BigInt(-shift);
}

/** What the server reads when this value is sent as a JSON number (drafts and payload values). */
export const sent = (value: string | number | null | undefined) => dec(toNumber(value));

export function text(value: bigint): string {
  const whole = value / SCALE;
  const fraction = (value % SCALE).toString().padStart(FRACTION_DIGITS, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

/** decimal.js rounding of a nonnegative result to 20 significant digits, half up. */
function roundToPrecision(value: bigint): bigint {
  const digits = digitCount(value);
  if (digits <= PRECISION) return value;
  const unit = TEN ** BigInt(digits - PRECISION);
  const rest = value % unit;
  return value - rest + (rest * TWO >= unit ? unit : ZERO);
}

/** The server's `decimal(0).plus(a).plus(b)…` in this order. */
export function serverSum(values: bigint[]): bigint {
  return values.reduce((total, value) => roundToPrecision(total + value), ZERO);
}

/**
 * An upper bound for the server's sum of these values in any order. Exact when
 * no partial sum can exceed 20 significant digits; otherwise each addition
 * adds at most one unit in the last kept digit.
 */
export function serverSumUpperBound(values: bigint[]): bigint {
  const exact = values.reduce((total, value) => total + value, ZERO);
  const finest = values.reduce((digits, value) => {
    if (value <= ZERO) return digits;
    let zeros = 0;
    for (let rest = value; rest % TEN === ZERO; rest /= TEN) zeros++;
    return Math.min(digits, zeros);
  }, FRACTION_DIGITS);
  if (digitCount(exact) - finest <= PRECISION) return exact;
  return exact + BigInt(values.length) * TEN ** BigInt(digitCount(exact) - PRECISION);
}

/** True when the value reaches the server unchanged as a JSON number. */
export const survivesJson = (value: bigint) => dec(Number(text(value))) === value;

/** The value itself, or the largest value below it, cut to fewer significant digits, that survives JSON. */
export function jsonSafeBelow(value: bigint): bigint {
  // A JSON number carries any 15 significant digits exactly.
  for (let digits = 17; digits > 0; digits--) {
    const unit = TEN ** BigInt(Math.max(0, digitCount(value) - digits));
    const cut = value - (value % unit);
    if (survivesJson(cut)) return cut;
  }
  return ZERO;
}
