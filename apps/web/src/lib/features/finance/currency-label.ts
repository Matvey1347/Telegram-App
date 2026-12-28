const HRYVNIA = "UAH";

/** Thousands and decimals follow the interface language when it is known. */
function numberLocale(locale?: string) {
  return locale === "ru" || locale === "en" ? locale : undefined;
}

/** Hryvnias are written «грн» in every interface language; other currencies keep their code. */
export function currencyLabel(currency: string | null | undefined) {
  const code = (currency ?? "").toUpperCase();
  return code === HRYVNIA ? "грн" : code;
}

/** Joins a ready number with its currency: «200грн» has no gap, «200 USD» has one. */
export function withCurrency(amount: string | number, currency: string | null | undefined) {
  const code = (currency ?? "").toUpperCase();
  return code === HRYVNIA ? `${amount}грн` : `${amount} ${code}`.trim();
}

/**
 * A money number without empty cents: «1 050,82», «200», never «200,00».
 * A string is a stored or typed amount: it keeps its own decimals («0.001»),
 * may use a comma, gives «—» when empty and stays as typed when unreadable.
 */
export function moneyNumber(amount: number | string | null | undefined, locale?: string) {
  let value = Number(amount ?? 0);
  let decimals = 2;
  if (typeof amount === "string") {
    const typed = amount.trim().replace(",", ".");
    if (!typed) return "—";
    value = Number(typed);
    if (!Number.isFinite(value)) return amount.trim();
    const fraction = /^-?\d*\.(\d+)$/.exec(typed)?.[1].replace(/0+$/, "") ?? "";
    decimals = Math.min(Math.max(fraction.length, 2), 20);
  }
  const whole = decimals === 2 ? Math.round(Math.abs(value) * 100) % 100 === 0 : false;
  return value.toLocaleString(numberLocale(locale), {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: decimals,
  });
}

/** The one way to write an amount with its currency: «1 050,82грн», «200 USD». */
export function moneyLabel(
  amount: number | string | null | undefined,
  currency: string | null | undefined,
  locale?: string,
) {
  const number = moneyNumber(amount, locale);
  return number === "—" ? number : withCurrency(number, currency);
}
