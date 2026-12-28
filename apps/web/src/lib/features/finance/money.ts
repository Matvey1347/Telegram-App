import { currencyPresentation } from "@telegram-system/shared";
import { moneyLabel, moneyNumber, withCurrency } from "./currency-label";
import type {
  CurrencyDisplayMode,
  CurrencySettings,
  ExchangeRate,
} from "../../api";

const SYMBOLS: Record<string, string> = {
  USD: "$",
  EUR: "€",
  PLN: "zł",
  UAH: "₴",
  GBP: "£",
  TRY: "₺",
  CAD: "C$",
  AUD: "A$",
  CHF: "CHF",
  JPY: "¥",
  CNY: "¥",
};

/** Any amount with its currency: «200грн», «1 050,82грн», «200 USD», «₴ 200». */
export function formatMoney(
  amount: number | string | null | undefined,
  currencyCode: string | null | undefined,
  currencyDisplayMode: CurrencyDisplayMode = "code",
  locale?: string,
) {
  const code = (currencyCode || "").toUpperCase();
  const formatted = moneyNumber(Number(amount ?? 0), locale);
  return currencyDisplayMode === "symbol"
    ? `${SYMBOLS[code] ?? code} ${formatted}`.trim()
    : withCurrency(formatted, code);
}

/** Empty cents are hidden everywhere now, so this is the same formatter. */
export const formatCompactMoney = formatMoney;

export function formatRate(
  value: number | string | null | undefined,
  maxFractionDigits = 10,
) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "-";
  const factor = 10 ** maxFractionDigits;
  const truncated = Math.trunc(number * factor) / factor;
  return new Intl.NumberFormat(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxFractionDigits,
  }).format(truncated);
}

export function getExchangeRate(
  rates: ExchangeRate[] | undefined,
  fromCurrency: string | null | undefined,
  toCurrency: string | null | undefined,
) {
  const from = String(fromCurrency || "").toUpperCase();
  const to = String(toCurrency || "").toUpperCase();
  if (!from || !to) return null;
  if (from === to) return 1;
  const directRate = (base: string, target: string) => {
    const direct = rates?.find(
      (rate) => rate.baseCurrency === base && rate.targetCurrency === target,
    );
    if (direct && Number(direct.rate) > 0) return Number(direct.rate);
    const reverse = rates?.find(
      (rate) => rate.baseCurrency === target && rate.targetCurrency === base,
    );
    if (reverse && Number(reverse.rate) > 0) return 1 / Number(reverse.rate);
    return null;
  };
  const direct = directRate(from, to);
  if (direct != null) return direct;
  const currencies = [
    ...new Set(
      (rates ?? []).flatMap((rate) => [rate.baseCurrency, rate.targetCurrency]),
    ),
  ];
  for (const bridge of currencies) {
    if (bridge === from || bridge === to) continue;
    const fromToBridge = directRate(from, bridge);
    const bridgeToTarget = directRate(bridge, to);
    if (fromToBridge != null && bridgeToTarget != null) {
      return fromToBridge * bridgeToTarget;
    }
  }
  return null;
}

export function convertMoney(
  amount: number | string | null | undefined,
  fromCurrency: string | null | undefined,
  toCurrency: string | null | undefined,
  rates: ExchangeRate[] | undefined,
) {
  const rate = getExchangeRate(rates, fromCurrency, toCurrency);
  if (rate == null) return null;
  return Number(amount ?? 0) * rate;
}

// R9443: CNY stays a real data currency, but users see it as UAH (converted
// with the same exchange rates as every other Finance conversion).
const CNY = "CNY";
const CNY_DISPLAY_CURRENCY = "UAH";

export type DisplayMoneyValue = {
  amount: number;
  currency: string;
  rateUnavailable: boolean;
};

/** A CNY display currency choice is shown as UAH; other codes pass through. */
export function displayCurrencyCode(currency: string | null | undefined) {
  const code = currency?.toUpperCase();
  return code === CNY ? CNY_DISPLAY_CURRENCY : code;
}

/** Converts CNY to UAH; without a rate keeps the source CNY amount flagged. */
export function toDisplayMoney(
  amount: number | string | null | undefined,
  currency: string | null | undefined,
  rates: ExchangeRate[] | undefined,
): DisplayMoneyValue {
  const code = (currency || "").toUpperCase();
  const value = Number(amount ?? 0);
  if (code !== CNY) return { amount: value, currency: code, rateUnavailable: false };
  const converted = convertMoney(value, CNY, CNY_DISPLAY_CURRENCY, rates);
  if (converted == null || !Number.isFinite(converted)) {
    return { amount: value, currency: CNY, rateUnavailable: true };
  }
  return { amount: converted, currency: CNY_DISPLAY_CURRENCY, rateUnavailable: false };
}

/** `formatMoney`/`formatCompactMoney` with the CNY -> UAH display rule. */
export function formatDisplayMoney(
  amount: number | string | null | undefined,
  currency: string | null | undefined,
  rates: ExchangeRate[] | undefined,
  currencyDisplayMode: CurrencyDisplayMode = "code",
  options: { compact?: boolean; rateNote?: string; locale?: string } = {},
) {
  const shown = toDisplayMoney(amount, currency, rates);
  if (!shown.rateUnavailable) {
    return formatMoney(shown.amount, shown.currency, currencyDisplayMode, options.locale);
  }
  const note = options.rateNote ?? "Exchange rate unavailable";
  return `${formatMoney(shown.amount, shown.currency, "code", options.locale)} · ${note}`;
}

export function getDominantMoneyAmount(
  entries: Array<{
    amount: number | string | null | undefined;
    currency: string | null | undefined;
    amountInPrimaryCurrency?: number | string | null;
  }>,
) {
  const totals = new Map<string, { amount: number; primaryAmount: number }>();
  for (const entry of entries) {
    const currency = String(entry.currency || "").toUpperCase();
    if (!currency) continue;
    const current = totals.get(currency) ?? { amount: 0, primaryAmount: 0 };
    current.amount += Number(entry.amount ?? 0);
    current.primaryAmount += Number(
      entry.amountInPrimaryCurrency ?? entry.amount ?? 0,
    );
    totals.set(currency, current);
  }
  const dominant = [...totals.entries()].sort(
    ([leftCurrency, left], [rightCurrency, right]) =>
      Math.abs(right.primaryAmount) - Math.abs(left.primaryAmount) ||
      leftCurrency.localeCompare(rightCurrency),
  )[0];
  return dominant
    ? {
        currency: dominant[0],
        amount: dominant[1].amount,
        amountInPrimary: dominant[1].primaryAmount,
      }
    : null;
}

export function getMoneyVariantTargets(
  currency: string | null | undefined,
  settings:
    | Pick<
        CurrencySettings,
        "primaryCurrency" | "secondaryCurrency" | "tertiaryCurrency"
      >
    | null
    | undefined,
) {
  const current = String(currency || "").toUpperCase();
  const primary = String(settings?.primaryCurrency || "").toUpperCase();
  const secondary = String(settings?.secondaryCurrency || "").toUpperCase();
  const tertiary = String(settings?.tertiaryCurrency || "UAH").toUpperCase();
  if (!current || !primary) return [];
  return [primary, secondary, tertiary].filter(
    (target, index, list) =>
      target && target !== current && list.indexOf(target) === index,
  );
}

export function getMoneyVariants(params: {
  amount: number | string | null | undefined;
  currency: string | null | undefined;
  settings:
    | Pick<
        CurrencySettings,
        | "primaryCurrency"
        | "secondaryCurrency"
        | "tertiaryCurrency"
        | "currencyDisplayMode"
      >
    | null
    | undefined;
  rates?: ExchangeRate[];
  amountInPrimary?: number | string | null;
}) {
  const { amount, currency, settings, rates, amountInPrimary } = params;
  const current = String(currency || "").toUpperCase();
  const primary = String(settings?.primaryCurrency || "").toUpperCase();
  const displayMode = settings?.currencyDisplayMode ?? "code";
  const targets = getMoneyVariantTargets(current, settings);

  return targets.map((target) => {
    let value: number | null = null;
    if (target === primary && amountInPrimary != null) {
      value = Number(amountInPrimary);
    } else if (current === primary && amountInPrimary != null) {
      const converted = convertMoney(amountInPrimary, primary, target, rates);
      value = converted == null ? null : converted;
    } else if (primary && amountInPrimary != null) {
      const converted = convertMoney(amountInPrimary, primary, target, rates);
      value = converted == null ? null : converted;
    } else {
      const converted = convertMoney(amount, current, target, rates);
      value = converted == null ? null : converted;
    }
    return {
      currency: target,
      amount: value,
      label:
        value == null
          ? "Rate missing"
          : formatDisplayMoney(value, target, rates, displayMode),
    };
  });
}

export function getMoneyPreview(params: {
  amount: number | string | null | undefined;
  currency: string | null | undefined;
  settings:
    | Pick<
        CurrencySettings,
        | "primaryCurrency"
        | "secondaryCurrency"
        | "tertiaryCurrency"
        | "currencyDisplayMode"
      >
    | null
    | undefined;
  rates?: ExchangeRate[];
  amountInPrimary?: number | string | null;
}) {
  const { amount, currency, settings, rates, amountInPrimary } = params;
  const displayMode = settings?.currencyDisplayMode ?? "code";
  const sourceCurrency = String(currency || "").toUpperCase();
  const primary = String(
    settings?.primaryCurrency || sourceCurrency,
  ).toUpperCase();
  const secondary = String(settings?.secondaryCurrency || "").toUpperCase();
  const tertiary = String(settings?.tertiaryCurrency || "UAH").toUpperCase();
  const ordered = [sourceCurrency, primary, secondary, tertiary].filter(
    (target, index, list) => target && list.indexOf(target) === index,
  );

  return ordered.map((target) => {
    const value =
      target === sourceCurrency
        ? Number(amount ?? 0)
        : target === primary && amountInPrimary != null
          ? Number(amountInPrimary)
          : amountInPrimary != null && primary
            ? convertMoney(amountInPrimary, primary, target, rates)
            : convertMoney(amount, currency, target, rates);
    return {
      currency: target,
      amount: value,
      label:
        value == null
          ? "Rate missing"
          : formatDisplayMoney(value, target, rates, displayMode),
    };
  });
}

export function formatMoneyPreview(
  params: Parameters<typeof getMoneyPreview>[0],
) {
  const [primary, secondary, tertiary] = getMoneyPreview(params);
  const firstLine = [primary, secondary]
    .filter(Boolean)
    .map((item) => (item.amount == null ? "Rate missing" : item.label))
    .join(" / ");
  const secondLine = tertiary
    ? tertiary.amount == null
      ? "Rate missing"
      : tertiary.label
    : "";
  return secondLine ? `${firstLine}\n${secondLine}` : firstLine;
}

export function amountInDisplayCurrency(
  amount: number | string | null | undefined,
  source: string | null | undefined,
  target: string,
  rates?: ExchangeRate[],
): number | null {
  if (amount == null || !source) return null;
  const value = Number(amount);
  if (!Number.isFinite(value)) return null;
  if (value === 0) return 0;
  const converted = convertMoney(value, source, target, rates);
  return converted != null && Number.isFinite(converted) ? converted : null;
}

/** The compact sign form («12 400 ₴»); empty cents are hidden here too. */
export function formatFinanceAmount(
  value: number,
  currency: string,
  signDisplay?: Intl.NumberFormatOptions["signDisplay"],
  locale?: string,
) {
  const language = locale === "ru" || locale === "en" ? locale : undefined;
  const options = { style: "currency", currency, signDisplay } as const;
  const full = new Intl.NumberFormat(language, options);
  // Whole at the currency's own precision: KWD has three decimals, JPY none.
  const scale = 10 ** (full.resolvedOptions().maximumFractionDigits ?? 2);
  const whole = Math.round(Math.abs(value) * scale) % scale === 0;
  const number = (whole
    ? new Intl.NumberFormat(language, { ...options, minimumFractionDigits: 0, maximumFractionDigits: 0 })
    : full)
    .formatToParts(value)
    .filter((part) => part.type !== "currency" && part.type !== "literal")
    .map((part) => part.value)
    .join("");
  return `${number} ${currencyPresentation(currency).symbol}`;
}

/** Minor units (kopecks, cents) of a bot price: «200грн», «$5», «5 XTR». */
export function formatMinorMoney(amountMinor: number, currency: string) {
  const code = currency.toUpperCase();
  if (code === "XTR") return `${amountMinor.toLocaleString()} XTR`;
  const value = amountMinor / 100;
  if (code === "UAH") return moneyLabel(value, code);
  const whole = Math.round(Math.abs(value) * 100) % 100 === 0;
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: code,
      ...(whole && { minimumFractionDigits: 0, maximumFractionDigits: 0 }),
    }).format(value);
  } catch {
    return moneyLabel(value, code);
  }
}

/** `formatFinanceAmount` with the CNY -> UAH display rule (R9443). */
export function formatFinanceDisplayAmount(
  value: number,
  currency: string,
  rates: ExchangeRate[] | undefined,
  signDisplay?: Intl.NumberFormatOptions["signDisplay"],
  rateNote = "Exchange rate unavailable",
) {
  const shown = toDisplayMoney(value, currency, rates);
  if (shown.rateUnavailable) {
    return `${formatMoney(shown.amount, shown.currency, "code")} · ${rateNote}`;
  }
  return formatFinanceAmount(shown.amount, shown.currency, signDisplay);
}
