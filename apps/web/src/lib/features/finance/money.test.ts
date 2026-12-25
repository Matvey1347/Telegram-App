import { describe, expect, it } from "vitest";
import {
  displayCurrencyCode,
  formatFinanceDisplayAmount,
  formatCompactMoney,
  formatDisplayMoney,
  formatFinanceAmount,
  formatMoneyPreview,
  getDominantMoneyAmount,
  getMoneyPreview,
  toDisplayMoney,
} from "./money";

describe("compact money", () => {
  it("hides zero cents but keeps real cents", () => {
    expect(formatCompactMoney(500, "UAH", "symbol")).toBe("₴ 500");
    expect(formatCompactMoney(500.65, "UAH", "symbol")).toBe("₴ 500.65");
    expect(formatCompactMoney(493.5, "UAH", "code")).toBe("493.50 UAH");
  });

  it("drops zero cents of a finance amount only when asked", () => {
    expect(formatFinanceAmount(12400, "USD")).toBe("12,400.00 $");
    expect(formatFinanceAmount(12400, "USD", undefined, true)).toBe("12,400 $");
    expect(formatFinanceAmount(12400.5, "USD", undefined, true)).toBe("12,400.50 $");
  });
});
const rates = [
  {
    id: "1",
    baseCurrency: "USD",
    targetCurrency: "EUR",
    rate: 0.5,
    date: "2026-08-08",
  },
  {
    id: "2",
    baseCurrency: "USD",
    targetCurrency: "UAH",
    rate: 40,
    date: "2026-08-08",
  },
  {
    id: "3",
    baseCurrency: "USD",
    targetCurrency: "PLN",
    rate: 3.639732,
    date: "2026-08-08",
  },
];

describe("money preview", () => {
  it("renders primary and secondary first, then tertiary currency on the next line", () => {
    const settings = {
      primaryCurrency: "USD",
      secondaryCurrency: "EUR",
      tertiaryCurrency: "UAH",
      currencyDisplayMode: "code" as const,
    };

    expect(
      formatMoneyPreview({ amount: 100, currency: "USD", settings, rates }),
    ).toBe("100.00 USD / 50.00 EUR\n4,000.00 UAH");
  });

  it("keeps preview currencies unique when UAH is already secondary", () => {
    const settings = {
      primaryCurrency: "USD",
      secondaryCurrency: "UAH",
      tertiaryCurrency: "UAH",
      currencyDisplayMode: "code" as const,
    };

    expect(
      getMoneyPreview({ amount: 100, currency: "USD", settings, rates }),
    ).toHaveLength(2);
  });

  it("converts secondary currency through a shared base rate", () => {
    const settings = {
      primaryCurrency: "USD",
      secondaryCurrency: "PLN",
      tertiaryCurrency: "UAH",
      currencyDisplayMode: "symbol" as const,
    };

    expect(
      formatMoneyPreview({ amount: 4000, currency: "UAH", settings, rates }),
    ).toBe("₴ 4,000.00 / $ 100.00\nzł 363.97");
  });

  it("keeps the source transaction currency first when it is not the workspace primary", () => {
    const settings = {
      primaryCurrency: "USD",
      secondaryCurrency: "PLN",
      tertiaryCurrency: "UAH",
      currencyDisplayMode: "code" as const,
    };

    expect(
      formatMoneyPreview({ amount: 1200, currency: "PLN", settings, rates }),
    ).toBe("1,200.00 PLN / 329.69 USD\n13,187.78 UAH");
  });

  it("uses the largest normalized currency total for mixed-currency aggregates", () => {
    expect(
      getDominantMoneyAmount([
        { amount: 1_200, currency: "PLN", amountInPrimaryCurrency: 330 },
        { amount: 50, currency: "USD", amountInPrimaryCurrency: 50 },
      ]),
    ).toEqual({ currency: "PLN", amount: 1_200, amountInPrimary: 330 });
  });
});

describe("CNY is displayed as UAH (R9443)", () => {
  const cnyRates = [
    { id: "c1", baseCurrency: "USD", targetCurrency: "CNY", rate: 7, date: "2026-12-21" },
    { id: "c2", baseCurrency: "USD", targetCurrency: "UAH", rate: 42, date: "2026-12-21" },
  ];

  it("converts a CNY amount to UAH with the existing rates", () => {
    expect(toDisplayMoney(100, "cny", cnyRates)).toEqual({
      amount: 600,
      currency: "UAH",
      rateUnavailable: false,
    });
    expect(formatDisplayMoney(100, "CNY", cnyRates, "code")).toBe("600.00 UAH");
    expect(formatDisplayMoney(100, "CNY", cnyRates, "symbol")).toBe("₴ 600.00");
    expect(formatDisplayMoney(100, "CNY", cnyRates, "code", { compact: true })).toBe("600 UAH");
  });

  it("keeps the CNY code and a note instead of 0 or NaN when the rate is missing", () => {
    expect(toDisplayMoney(100, "CNY", undefined)).toEqual({
      amount: 100,
      currency: "CNY",
      rateUnavailable: true,
    });
    expect(formatDisplayMoney(100, "CNY", [], "symbol", { rateNote: "курс недоступен" })).toBe(
      "100.00 CNY · курс недоступен",
    );
    expect(formatDisplayMoney(100, "CNY", [], "code")).toBe("100.00 CNY · Exchange rate unavailable");
  });

  it("leaves UAH and other currencies unchanged", () => {
    expect(formatDisplayMoney(500, "UAH", cnyRates, "code")).toBe("500.00 UAH");
    expect(formatDisplayMoney(10, "USD", cnyRates, "symbol")).toBe("$ 10.00");
    expect(toDisplayMoney(10, "USD", cnyRates)).toEqual({ amount: 10, currency: "USD", rateUnavailable: false });
  });

  it("maps a CNY display currency to UAH", () => {
    expect(displayCurrencyCode("cny")).toBe("UAH");
    expect(displayCurrencyCode("USD")).toBe("USD");
    expect(displayCurrencyCode(undefined)).toBeUndefined();
  });

  it("converts CNY in finance amounts and keeps CNY with a note without a rate", () => {
    expect(formatFinanceDisplayAmount(100, "CNY", cnyRates)).toBe("600.00 ₴");
    expect(formatFinanceDisplayAmount(100, "CNY", [], undefined, "курс недоступен")).toBe(
      "100.00 CNY · курс недоступен",
    );
    expect(formatFinanceDisplayAmount(100, "UAH", cnyRates)).toBe("100.00 ₴");
  });

  it("labels a CNY preview currency as UAH", () => {
    const settings = {
      primaryCurrency: "USD",
      secondaryCurrency: "CNY",
      tertiaryCurrency: "UAH",
      currencyDisplayMode: "code" as const,
    };
    expect(formatMoneyPreview({ amount: 10, currency: "USD", settings, rates: cnyRates })).toBe(
      "10.00 USD / 420.00 UAH\n420.00 UAH",
    );
  });
});
