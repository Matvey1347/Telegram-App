import type { TelegramChannel, TelegramChannelNetwork } from "@/lib/api";
import { getChannelContentHorizonIndicator } from "../channel-booking-indicator";
import { channelSpend } from "../channel-economics-summary";

type Economics = Pick<
  NonNullable<TelegramChannelNetwork["summary"]["assetEconomics"]>,
  "revenue" | "purchasePrice" | "adSpend" | "paybackPercent" | "estimatedAdsRemaining" | "conversionUnavailable"
>;

export type Payback = {
  /** `none`: nothing was invested; `unknown`: the figures cannot be compared yet. */
  state: "percent" | "none" | "unknown";
  /** Exact; rounded only where it is shown, so sorting keeps the difference. */
  percent: number;
  earned: number | null;
  spent: number;
  adsLeft: number | null;
};

export function paybackOf(economics?: Economics | null): Payback {
  const spent = channelSpend(economics?.purchasePrice, economics?.adSpend);
  const percent = economics?.paybackPercent;
  const unknown = !economics || economics.conversionUnavailable;
  return {
    state: unknown ? "unknown" : percent != null ? "percent" : spent > 0 ? "unknown" : "none",
    percent: unknown || percent == null ? 0 : percent,
    earned: unknown ? null : economics.revenue,
    spent: unknown ? 0 : spent,
    adsLeft: unknown ? null : economics.estimatedAdsRemaining,
  };
}

/** The three prices the owner sells by, chosen by hours in the feed: the names of formats may change. */
const FORMATS = [["h24", "channelsV2.hours24"], ["h48", "channelsV2.hours48"], ["permanent", "channelsV2.noDeletion"]] as const;
/** The API prices a format from this many mature posts; the classic card shows the same counter. */
export const PRICE_SAMPLE = 3;

export type FormatPricing = NonNullable<NonNullable<TelegramChannelNetwork["summary"]["assetEconomics"]>["formatPricing"]>;

export const pricesOf = (pricing?: FormatPricing | null) => FORMATS.flatMap(([key, label]) => {
  const format = pricing?.[key];
  return format
    ? [{ key, label, price: format.estimatedPrice || null, views: format.expectedViews, posts: Math.min(PRICE_SAMPLE, format.postsSampleCount) }]
    : [];
});

/** Everything a channel card and row show, from the list response alone. */
export function channelFigures(channel: TelegramChannel) {
  const preview = channel.preview;
  const economics = preview?.displayAssetEconomics ?? preview?.financialSummary?.assetEconomics;
  const pricing = economics?.formatPricing;
  const currency = economics?.currency || channel.adBaseCurrency || "USD";
  const schedule = preview?.bookingSchedule;
  const owned = Boolean(channel.adminLinks?.length);
  const connection = preview?.systemBotConnection;
  return {
    owned,
    currency,
    // The audience snapshot first, as the classic screen does; null when neither is known.
    subscribers: preview?.audience?.subscribersCount ?? channel.currentSubscribersCount ?? null,
    month: preview?.audienceTrend?.metrics.subscribers ?? null,
    payback: paybackOf(economics),
    // The two parts of `payback.spent`, each counted the way `channelSpend` counts it.
    purchase: channelSpend(economics?.purchasePrice, 0),
    adSpend: channelSpend(0, economics?.adSpend),
    conversionUnavailable: Boolean(economics?.conversionUnavailable),
    rateMissing: Boolean(economics?.rateNote || pricing?.rateNote),
    priceCurrency: pricing?.currency || currency,
    prices: pricesOf(pricing),
    contentUntil: schedule?.lastScheduledAt ?? null,
    contentLow: getChannelContentHorizonIndicator(schedule).daysAhead <= 7,
    botMissing: owned && Boolean(connection && !connection.connected),
    autopilot: schedule?.aiPosting?.autopilot ?? null,
    pending: schedule?.pendingJoinRequests ?? null,
    viewRate: preview?.audience?.viewRate ?? null,
    reactionRate: preview?.audience?.reactionRate ?? null,
  };
}

export type ChannelFigures = ReturnType<typeof channelFigures>;
export type ChannelSort = "subscribers" | "payback" | "decline" | "content";

export function sortChannels(channels: readonly TelegramChannel[], sort: ChannelSort) {
  const rank = ({ subscribers, payback, month, contentUntil }: ChannelFigures) => ({
    subscribers: subscribers == null ? 1 : -subscribers,
    payback: payback.state === "percent" ? -payback.percent : 1,
    decline: month?.percentChange ?? Number.MAX_SAFE_INTEGER,
    content: contentUntil ? Date.parse(contentUntil) : 0,
  })[sort];
  return channels
    .map((channel) => ({ channel, rank: rank(channelFigures(channel)) }))
    .sort((a, b) => a.rank - b.rank || a.channel.title.localeCompare(b.channel.title))
    .map(({ channel }) => channel);
}
