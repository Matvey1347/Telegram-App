import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { currencyLabel, moneyLabel, withCurrency } from "./currency-label";
import { formatCompactMoney, formatFinanceAmount, formatMoney } from "./money";

describe("hryvnia wording (owner, 24.12.2026)", () => {
  it("writes hryvnias as small «грн» in any language and keeps other codes", () => {
    expect(currencyLabel("uah")).toBe("грн");
    expect(currencyLabel("UAH")).toBe("грн");
    expect(currencyLabel("USD")).toBe("USD");
    expect(currencyLabel(null)).toBe("");
  });

  it("puts no gap between the number and «грн» and keeps it for other currencies", () => {
    expect(withCurrency("12.5K", "UAH")).toBe("12.5Kгрн");
    expect(withCurrency(200, "usd")).toBe("200 USD");
    expect(moneyLabel(200, "UAH", "ru")).toBe("200грн");
    expect(moneyLabel(-1300, "UAH", "ru")).toMatch(/^-1\s300грн$/);
    expect(moneyLabel(1050.82, "UAH", "ru")).toMatch(/^1\s050,82грн$/);
    expect(moneyLabel("1050.82", "UAH", "en")).toBe("1,050.82грн");
    expect(moneyLabel(200, "USD", "ru")).toBe("200 USD");
  });

  it("never shows empty cents, whatever the currency", () => {
    expect(moneyLabel("200.00", "EUR", "en")).toBe("200 EUR");
    expect(moneyLabel(1050.5, "EUR", "en")).toBe("1,050.50 EUR");
    for (const format of [formatMoney, formatCompactMoney]) {
      expect(format(200, "UAH")).toBe("200грн");
      expect(format(200, "USD")).toBe("200 USD");
      expect(format(493.5, "UAH", "code", "en")).toBe("493.50грн");
      expect(format(1050.82, "UAH", "code", "ru")).toMatch(/^1\s050,82грн$/);
      expect(format(500, "UAH", "symbol")).toBe("₴ 500");
    }
    expect(formatFinanceAmount(12400, "UAH", undefined, "en")).toBe("12,400 ₴");
    expect(formatFinanceAmount(12400.5, "USD", undefined, "en")).toBe("12,400.50 $");
    expect(formatFinanceAmount(-1300, "UAH", undefined, "ru")).toMatch(/^-1\s300 ₴$/);
  });

  it("hides an empty fraction only when the amount is whole at the currency's own precision", () => {
    const number = (value: number, currency: string) => formatFinanceAmount(value, currency, undefined, "en").split(" ")[0];
    expect(number(1.001, "KWD")).toBe("1.001");
    expect(number(0.001, "KWD")).toBe("0.001");
    expect(number(1, "KWD")).toBe("1");
    expect(number(200, "UAH")).toBe("200");
    expect(number(1050.82, "UAH")).toBe("1,050.82");
    expect(number(200, "USD")).toBe("200");
    expect(number(1050.82, "USD")).toBe("1,050.82");
    expect(number(1500, "JPY")).toBe("1,500");
  });
});

describe("a stored or typed amount given as a string", () => {
  it("keeps its own decimals instead of rounding to cents", () => {
    expect(moneyLabel("0.001", "BTC", "en")).toBe("0.001 BTC");
    expect(moneyLabel("0.00000000649", "UAH", "en")).toBe("0.00000000649грн");
    expect(moneyLabel("354.60000000", "UAH", "en")).toBe("354.60грн");
    expect(moneyLabel("200.000", "USD", "en")).toBe("200 USD");
  });

  it("reads a typed comma and never turns an empty or unfinished value into NaN or zero", () => {
    expect(moneyLabel("12,50", "UAH", "en")).toBe("12.50грн");
    expect(moneyLabel("", "UAH")).toBe("—");
    expect(moneyLabel("  ", "USD")).toBe("—");
    expect(moneyLabel("-", "UAH")).toBe("-грн");
  });
});

/**
 * Nexeloq screens must not glue a currency code to a number or a caption by
 * hand: `${price} ${currency}`, `{price} {currency}`, `Price (${currency})`.
 * They go through currencyLabel / withCurrency / moneyLabel instead.
 */
describe("no hand-written currency code in Nexeloq components", () => {
  const root = join(__dirname, "../../../components");
  /** Not shown to the owner as an amount: bot post text and stored keys. */
  const allowed = new Set([
    "features/telegram/telegram/telegram-channel-message-template-format.ts",
    "features/telegram/telegram/telegram-channel-message-template-price-options.tsx",
  ]);
  const bare = /(?<![=\w])\$?\{[\w.?!]*[cC]urrency(Code)?( \?\? "")?\}/;
  /** The same code handed to a translated text: `t("…", { currency })`. */
  const translated = /\bt\([^{]*\{ (from|to|currency)(: [\w.?]*[cC]urrency)?( \}|,)/;
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? files(join(dir, entry.name))
        : /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
          ? [join(dir, entry.name)]
          : [],
    );

  it("finds no bare currency interpolation", () => {
    const found = files(root).flatMap((file) => {
      const name = relative(root, file);
      if (allowed.has(name)) return [];
      return readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line, index) => (bare.test(line) || translated.test(line) ? [`${name}:${index + 1}: ${line.trim()}`] : []));
    });
    expect(found).toEqual([]);
  });
});
