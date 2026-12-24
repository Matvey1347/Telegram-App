import { LONG_TOP_AD_FORMAT, type TelegramAdProduct, type TelegramAdSalePlacement } from "@telegram-system/shared";

/**
 * 2/48 is not a format of the channel: it is the channel's 1/48 with a second hour on top, chosen for one
 * placement. In the windows it is one more option next to 1/48, and its id carries that choice.
 */
const LONG_TOP = `:top${LONG_TOP_AD_FORMAT.topDurationMinutes}`;
const channelFormatId = (id: string) => id.endsWith(LONG_TOP) ? id.slice(0, -LONG_TOP.length) : id;

/** The formats to choose from: 2/48 follows 1/48, so the first one, the default, is never 2/48. */
export function withLongTopFormats(productsByChannelId: Record<string, TelegramAdProduct[]>): Record<string, TelegramAdProduct[]> {
  return Object.fromEntries(Object.entries(productsByChannelId).map(([channelId, products]) => [channelId,
    products.flatMap((product) => product.name.trim() === LONG_TOP_AD_FORMAT.baseName
      ? [product, { ...product, id: product.id + LONG_TOP, name: LONG_TOP_AD_FORMAT.name, topDurationMinutes: LONG_TOP_AD_FORMAT.topDurationMinutes }]
      : [product])]));
}

type SoldFormat = Pick<TelegramAdSalePlacement, "telegramAdProductId" | "topDurationMinutesSnapshot" | "feedDurationHoursSnapshot" | "isPermanentSnapshot">;

export const soldWithLongTop = (placement: Omit<SoldFormat, "telegramAdProductId">) => !placement.isPermanentSnapshot &&
  placement.topDurationMinutesSnapshot === LONG_TOP_AD_FORMAT.topDurationMinutes && placement.feedDurationHoursSnapshot === 48;

/** The format an existing placement was sold in. */
export const placementFormatId = (placement: SoldFormat) =>
  placement.telegramAdProductId ? placement.telegramAdProductId + (soldWithLongTop(placement) ? LONG_TOP : "") : "";

/** The option to show as chosen. A channel's own format can also be two hours on top; it has one option. */
export const chosenFormatId = (id: string, products: TelegramAdProduct[]) =>
  products.some((product) => product.id === id) ? id : channelFormatId(id);

/** Choosing the sold format again takes the edit back instead of making a new one. */
export const pickFormat = (placement: SoldFormat, id: string, products: TelegramAdProduct[]) =>
  chosenFormatId(placementFormatId(placement), products) === id ? placementFormatId(placement) : id;

/** The two fields the server reads. `sold` is the placement being edited: only there one hour has to be said. */
export function adFormatRequest(id: string | null | undefined, sold?: SoldFormat): { telegramAdProductId: string | null; topDurationMinutes?: number } {
  const productId = channelFormatId(id ?? "") || null;
  if (id && id !== productId) return { telegramAdProductId: productId, topDurationMinutes: LONG_TOP_AD_FORMAT.topDurationMinutes };
  return sold && productId && productId === sold.telegramAdProductId && soldWithLongTop(sold)
    ? { telegramAdProductId: productId, topDurationMinutes: 60 } : { telegramAdProductId: productId };
}
