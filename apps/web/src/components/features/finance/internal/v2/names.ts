import type { TranslationKey } from "@/i18n/catalog";
import type { Transaction, TransactionCategory } from "@/lib/api";
import type { useI18n } from "@/providers/i18n-provider";

type T = ReturnType<typeof useI18n>["t"];

/** The server writes these names in English; only what the member sees is translated, never the stored value. */
const CATEGORIES: Record<string, TranslationKey> = {
  "Ad Sales": "money.categoryAdSales",
  "Telegram Ad Sales Reversal": "money.categoryReversal",
  Investment: "money.categoryInvestment",
  Advertising: "money.categoryAdvertising",
  "Buy Channels": "money.categoryChannels",
  Salary: "money.categorySalary",
};

const TITLES: [RegExp, TranslationKey][] = [
  [/^(Ad sale|Telegram ad sale payment \S+)$/, "money.adSale"],
  [/^Opening investment$/, "money.openingInvestment"],
  [/^Investment from (.+)$/, "money.investmentFrom"],
  [/^Sales commission paid to (.+)$/, "money.commissionTo"],
  [/^Reinvestment withdrawn by (.+)$/, "money.reinvestmentBy"],
  [/^Mutual promotion: (.+)$/, "money.mutualPromotion"],
];

export function categoryName(category: Pick<TransactionCategory, "name" | "isSystem">, t: T) {
  const key = category.isSystem && CATEGORIES[category.name];
  return key ? t(key) : category.name;
}

/** Old operations keep only the text of a system category, without a link to it. */
export const operationCategory = (item: Transaction, t: T) => categoryName(item.categoryRef ?? { name: item.category, isSystem: true }, t);

/** The name of the deal or what the member wrote; nothing when the operation has only its category. */
export function operationTitle(item: Transaction, t: T) {
  const title = item.adSalePayment?.saleTitle || item.description;
  for (const [pattern, key] of TITLES) {
    const match = title?.match(pattern);
    if (match) return t(key, { name: match[1] ?? "" });
  }
  return title;
}
