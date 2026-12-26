import type { Prisma } from '@prisma/client';
import {
  AD_DEFAULT_TOP_MINUTES,
  PERMANENT_AD_FORMAT_NAME,
  type AdFormatChoice,
} from '@telegram-system/shared';

/** A channel's format keeps an ad on top for one hour (owner's rule, 2026-12-24). */
export const AD_SALES_TOP_DURATION_MINUTES = AD_DEFAULT_TOP_MINUTES;

export const PERMANENT_AD_SALES_FORMAT = PERMANENT_AD_FORMAT_NAME;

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
 * The terms one placement is sold on. The feed and the removal time are the
 * channel format's own; the sale names them only where the channel has no such
 * format, and then nothing is added to the price list. The time on top is the
 * format's (one hour) unless the sale names another.
 */
export function soldAdSalesTerms(
  product:
    | {
        topDurationMinutes: number | null;
        feedDurationHours: number | null;
        deleteAfterHours: number | null;
        isPermanent: boolean;
      }
    | null
    | undefined,
  choice: AdFormatChoice,
) {
  if (product)
    return {
      topDurationMinutesSnapshot:
        choice.topDurationMinutes ?? product.topDurationMinutes,
      feedDurationHoursSnapshot: product.feedDurationHours,
      deleteAfterHoursSnapshot: product.deleteAfterHours,
      isPermanentSnapshot: product.isPermanent,
    };
  const isPermanent = choice.isPermanent === true;
  const feed = isPermanent ? null : (choice.feedDurationHours ?? null);
  return {
    topDurationMinutesSnapshot:
      choice.topDurationMinutes ??
      (isPermanent || feed != null ? AD_SALES_TOP_DURATION_MINUTES : null),
    feedDurationHoursSnapshot: feed,
    deleteAfterHoursSnapshot: feed,
    isPermanentSnapshot: isPermanent,
  };
}

/**
 * Format of an existing deal. Only 1/48 and 1/72 were renamed, so only they
 * (and a deal without a product) are named by the hours the deal was sold
 * with; every other format keeps its own name.
 */
export function soldAdSalesFormatName(
  placement: {
    topDurationMinutesSnapshot: number | null;
    feedDurationHoursSnapshot: number | null;
    isPermanentSnapshot: boolean;
  },
  productName: string | null,
) {
  if (
    productName !== null &&
    !ONE_HOUR_FORMATS.has(currentAdSalesProductName(productName).trim())
  )
    return productName;
  if (placement.isPermanentSnapshot) return PERMANENT_AD_SALES_FORMAT;
  const top = placement.topDurationMinutesSnapshot;
  const feed = placement.feedDurationHoursSnapshot;
  if (top == null || feed == null) return productName;
  return `${top % 60 === 0 ? top / 60 : `${top}m`}/${feed}`;
}

/**
 * Renames format keys; a value already stored under the current name wins.
 * Names in `separate` belong to a product of their own and stay.
 */
export function currentAdSalesProductKeys(
  record: Record<string, string>,
  separate: ReadonlySet<string>,
) {
  const current = (name: string) =>
    separate.has(name) ? name : currentAdSalesProductName(name);
  return Object.fromEntries([
    ...Object.entries(record).map(([name, value]) => [current(name), value]),
    ...Object.entries(record).filter(([name]) => current(name) === name),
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
