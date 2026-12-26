/** The owner reads hryvnias as «грн»; every other currency keeps its code. */
export function currencyLabel(currency: string | null | undefined, locale?: string) {
  const code = (currency ?? "").toUpperCase();
  return code === "UAH" && locale === "ru" ? "грн" : code;
}

/** "1 050,82 грн": grouped in the interface language, without empty cents. */
export function moneyLabel(amount: number | string | null | undefined, currency: string | null | undefined, locale?: string) {
  const value = Number(amount ?? 0), cents = Math.round(Math.abs(value) * 100) % 100 !== 0;
  const number = value.toLocaleString(locale === "ru" ? "ru" : "en", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: 2 });
  return `${number} ${currencyLabel(currency, locale)}`.trim();
}
