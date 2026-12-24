import type { Prisma } from '@prisma/client';

/** An ad always stays on top for one hour (owner's rule, 2026-12-24). */
export const AD_SALES_TOP_DURATION_MINUTES = 60;

/**
 * Names used before the one-hour rule. An API instance that is still running
 * during a deploy can create such a product again, and a stored bot step can
 * still carry the name, so every reader treats them as the current formats.
 */
const RENAMED_FORMATS = new Map([
  ['2/48', '1/48'],
  ['3/72', '1/72'],
]);

export const RENAMED_AD_SALES_PRODUCT_NAMES = [...RENAMED_FORMATS.keys()];

export function currentAdSalesProductName(name: string) {
  return RENAMED_FORMATS.get(name.trim()) ?? name;
}

const ONE_HOUR_FORMATS = new Set(RENAMED_FORMATS.values());

/**
 * Product (or product input) under its current name. 1/48 and 1/72 are always
 * one hour on top, whatever was stored or sent; other formats keep their own.
 */
export function currentAdSalesProduct<
  T extends { name?: string; topDurationMinutes?: number | null },
>(product: T): T {
  if (product.name === undefined) return product;
  const name = currentAdSalesProductName(product.name);
  return ONE_HOUR_FORMATS.has(name.trim())
    ? { ...product, name, topDurationMinutes: AD_SALES_TOP_DURATION_MINUTES }
    : product;
}

/**
 * Format of an existing deal: the hours it was sold with. The linked product
 * may have been renamed since, so its name is only used without those hours.
 */
export function soldAdSalesFormatName(
  placement: {
    topDurationMinutesSnapshot: number | null;
    feedDurationHoursSnapshot: number | null;
  },
  productName: string | null,
) {
  const top = placement.topDurationMinutesSnapshot;
  const feed = placement.feedDurationHoursSnapshot;
  if (top == null || feed == null) return productName;
  return `${top % 60 === 0 ? top / 60 : `${top}m`}/${feed}`;
}

/** Renames format keys; a value already stored under the current name wins. */
export function currentAdSalesProductKeys(record: Record<string, string>) {
  return Object.fromEntries([
    ...Object.entries(record).map(([name, value]) => [
      currentAdSalesProductName(name),
      value,
    ]),
    ...Object.entries(record).filter(
      ([name]) => currentAdSalesProductName(name) === name,
    ),
  ]) as Record<string, string>;
}

/** Hides an old-name product whose channel already has the current format. */
export const NOT_SUPERSEDED_AD_SALES_PRODUCT: Prisma.TelegramAdProductWhereInput =
  {
    NOT: [...RENAMED_FORMATS].map(([name, current]) => ({
      name,
      telegramChannel: { adProducts: { some: { name: current } } },
    })),
  };
