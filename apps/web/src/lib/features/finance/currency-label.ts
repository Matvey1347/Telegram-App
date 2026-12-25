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

/** A money number without empty cents: «1 050,82», «200», never «200,00». */
export function moneyNumber(amount: number | string | null | undefined, locale?: string) {
  const value = Number(amount ?? 0);
  const cents = Math.round(Math.abs(value) * 100) % 100 !== 0;
  return value.toLocaleString(numberLocale(locale), {
    minimumFractionDigits: cents ? 2 : 0,
    maximumFractionDigits: 2,
  });
}

/** The one way to write an amount with its currency: «1 050,82грн», «200 USD». */
export function moneyLabel(
  amount: number | string | null | undefined,
  currency: string | null | undefined,
  locale?: string,
) {
  return withCurrency(moneyNumber(amount, locale), currency);
}
