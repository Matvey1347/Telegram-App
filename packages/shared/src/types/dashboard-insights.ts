import type { ResolvedEmoji } from "./resolved-emoji";
import type { TelegramChannelTrafficSourceKind } from "./telegram-channel-traffic-attribution";

export type DashboardRetainedEarnings = {
  reinvestedEarningsForPeriod?: number;
};

export type DashboardAdvertisingRevenue = {
  /** Advertising receipts in the workspace currency for the selected period. */
  advertisingRevenueForPeriod?: number;
};

export type DashboardTrafficKind = Exclude<
  TelegramChannelTrafficSourceKind,
  "UNATTRIBUTED"
>;

export type DashboardTrafficSource = {
  kind: DashboardTrafficKind;
  trackedLinks: number;
  measuredLinks: number;
  arrivals: number | null;
  requests: number | null;
  joined: number | null;
  departures: number | null;
  departurePercent: number | null;
  spend: number | null;
  costPerRequest: number | null;
  costPerSubscriber: number | null;
};

export type DashboardRequestPrice = { amount: number; currency: string };

export type DashboardChannelBreakEven = {
  id: string;
  title: string;
  avatarPresentation?: ResolvedEmoji | null;
  adRevenue: number;
  subscriberLoss: number | null;
  subscriberChange: {
    opening: number;
    closing: number;
    openingAt: string;
    closingAt: string;
    partial: boolean;
  } | null;
  mutualPromotionArrivals: number | null;
  mutualPromotionCoverage: "none" | "partial" | "measured";
};

export type DashboardSpendingMix = {
  advertising: number;
  channelPurchases: number;
  otherChannelExpenses: number;
};

export type DashboardSalesMix = {
  total: number;
  owner: number;
  otherSellers: number;
  unassigned: number;
  external: number;
  revenueBySeller?: {
    id: string | null;
    name: string | null;
    amount: number;
  }[];
};
