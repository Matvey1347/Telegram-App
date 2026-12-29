import { AD_DEFAULT_TOP_MINUTES, AD_FEED_HOURS, PERMANENT_AD_FORMAT_NAME, type TelegramAdProduct, type TelegramAdSalePlacement } from "@telegram-system/shared";

/**
 * A sale chooses the feed (24, 48, 72 hours or no auto-delete) in any channel and, apart from it, the time on top.
 * A feed the channel's price list has no format for is an option without a price: its id starts with "feed:".
 */
const FEED = "feed:";
const feedId = (feed: number | null) => FEED + (feed ?? "permanent");
const feedName = (feed: number | null) => feed === null ? PERMANENT_AD_FORMAT_NAME : `1/${feed}`;

/** The formats to choose from: the channel's own first, then the feeds it has no format for. `channelIds` are shown even without a price list. */
export function withEveryFeed(productsByChannelId: Record<string, TelegramAdProduct[]>, currencyOf: (channelId: string) => string, channelIds: string[] = []) {
  return Object.fromEntries([...new Set([...Object.keys(productsByChannelId), ...channelIds])].map((channelId) => {
    const products = (productsByChannelId[channelId] ?? []).filter((product) => product.isActive !== false);
    const missing = [...AD_FEED_HOURS, null].filter((feed) => !products.some((product) => product.name.trim() === feedName(feed)));
    return [channelId, [...products, ...missing.map((feed, index): TelegramAdProduct => ({
      id: feedId(feed), workspaceId: products[0]?.workspaceId ?? "", telegramChannelId: channelId, name: feedName(feed), description: null,
      topDurationMinutes: AD_DEFAULT_TOP_MINUTES, feedDurationHours: feed, deleteAfterHours: feed, isPermanent: feed === null,
      defaultPricingMode: "CPM", defaultCpm: null, defaultFixedPrice: null, minimumPrice: null, currency: products[0]?.currency ?? currencyOf(channelId),
      isActive: true, position: 1000 + index, createdAt: "", updatedAt: "" }))]];
  }));
}

/** A feed outside the channel's price list has no price to ask for: it is written by hand. */
export const isPricelessFormat = (id: string) => id.startsWith(FEED);

type SoldFormat = Pick<TelegramAdSalePlacement, "telegramAdProductId" | "feedDurationHoursSnapshot" | "isPermanentSnapshot">;

/** Include a sold inactive product only in its own placement editor. */
export function placementFormatChoices(products: TelegramAdProduct[], catalog: TelegramAdProduct[], placement: SoldFormat, v2: boolean) {
  return [...products, ...(v2 ? catalog.filter((product) => product.isActive === false && product.id === placement.telegramAdProductId) : [])];
}

/** The format an existing placement was sold in; a deal without a format of the channel is named by its feed. */
export const placementFormatId = (placement: SoldFormat) => placement.telegramAdProductId ??
  (placement.isPermanentSnapshot ? feedId(null) : placement.feedDurationHoursSnapshot != null ? feedId(placement.feedDurationHoursSnapshot) : "");

/** The option to show as chosen: a feed sold before the channel had a format for it is that format now. */
export function chosenFormatId(id: string, products: TelegramAdProduct[]) {
  if (!id.startsWith(FEED) || products.some((product) => product.id === id)) return id;
  const feed = id.slice(FEED.length);
  return products.find((product) => product.name.trim() === feedName(feed === "permanent" ? null : Number(feed)))?.id ?? id;
}

/** Choosing the sold format again takes the edit back instead of making a new one. */
export const pickFormat = (placement: SoldFormat, id: string, products: TelegramAdProduct[]) =>
  chosenFormatId(placementFormatId(placement), products) === id ? placementFormatId(placement) : id;

const topText = (minutes: number) => minutes % 60 ? `${minutes}m` : String(minutes / 60);

/** "1/48" sold with two hours on top reads "2/48"; a name of the channel's own stays as it is. */
export function formatLabel(name: string, topMinutes?: number | null) {
  const feed = /^\d+\/(\d+)$/.exec(name.trim())?.[1];
  return feed && topMinutes ? `${topText(topMinutes)}/${feed}` : name;
}

/** The fields the server reads. Without `topMinutes` the format keeps its own time on top. */
export function adFormatRequest(id: string | null | undefined, topMinutes?: number | null):
  { telegramAdProductId: string | null; topDurationMinutes?: number; feedDurationHours?: number; isPermanent?: boolean } {
  const top = topMinutes ? { topDurationMinutes: topMinutes } : {};
  if (!id?.startsWith(FEED)) return { telegramAdProductId: id || null, ...top };
  const feed = id.slice(FEED.length);
  if (feed === "permanent") return { telegramAdProductId: null, isPermanent: true, ...top };
  // Hours of a removed format of the channel (36, say) are not a choice of the server: unnamed, they stay as sold.
  const hours = AD_FEED_HOURS.find((item) => item === Number(feed));
  return { telegramAdProductId: null, ...(hours ? { feedDurationHours: hours } : {}), ...top };
}
