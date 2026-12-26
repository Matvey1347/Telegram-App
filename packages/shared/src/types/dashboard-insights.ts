import type { ResolvedEmoji } from "./resolved-emoji";
import type { DisplayMoney } from "./display-money";
import type { TelegramChannelTrafficSourceKind } from "./telegram-channel-traffic-attribution";

export type DashboardRetainedEarnings = {
  reinvestedEarningsForPeriod?: number;
};

export type DashboardAdvertisingRevenue = {
  /** Allocated advertising revenue recognized in the workspace currency for the selected period. */
  advertisingRevenueForPeriod?: number;
  /** Actual ledger movements rather than placement-date recognition. */
  cashFlowForPeriod?: {
    income: number;
    expenses: number;
    net: number;
    /** Part of `income` received from advertising (cash, by receipt date). */
    advertising?: number;
  };
};

export type DashboardHeadlineMoney = {
  advertisingRevenue?: DisplayMoney;
  cashFlow?: {
    income: DisplayMoney;
    expenses: DisplayMoney;
    net: DisplayMoney;
    advertising?: DisplayMoney;
  };
  financeMix?: {
    investments: DisplayMoney;
    reinvestments: DisplayMoney;
    channelExpenses: DisplayMoney;
    otherExpenses: DisplayMoney;
  };
  accountBalance?: DisplayMoney[];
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

export type DashboardComparisonMetrics = {
  earned: number | null;
  /** Actual Telegram departures, expressed as a non-positive number. */
  unsubscribed: number | null;
  reach24: number | null;
  reach48: number | null;
  reach72: number | null;
  requestPrice: number | null;
  breakEvenInvestment: number | null;
};

/** Looser per-channel inputs for the channel rating when the strict metrics
 * are null (sparse history). Always labelled as an estimate by the client. */
export type DashboardComparisonChannelEstimate = {
  /** Subscribers closest to the period start within two days, null = no nearby snapshot. */
  startSubscribers: number | null;
  /** Departures / joins from the observed days, scaled to the whole period. */
  left: number | null;
  joined: number | null;
  observedDays: number;
  totalDays: number;
  /** Average views of posts of the period at ~48h (12-120h window). */
  reach: number | null;
};

export type DashboardComparisonPeriod = {
  from: string;
  to: string;
  partial?: boolean;
  completedThrough?: string | null;
  overall: DashboardComparisonMetrics;
  /** Counts of channels with complete observations contributing to measured totals. */
  coverage?: {
    unsubscribed: { measured: number; total: number };
    breakEvenInvestment: { measured: number; total: number };
  };
  channels: Array<{
    id: string;
    title: string;
    photoUrl: string | null;
    avatarPresentation?: ResolvedEmoji | null;
    metrics: DashboardComparisonMetrics;
    /** Whether automatic collection of Telegram channel statistics is enabled. */
    channelStatsSyncEnabled?: boolean;
    channelStatsHealth?: import("./telegram-channel-source-health").TelegramChannelSourceHealth;
    estimate?: DashboardComparisonChannelEstimate;
    /** Measured channel request price of the period (campaign spend / joined), dashboard currency. */
    actualRequestPrice?: number | null;
    /** Card CPM and target CPA in dashboard currency; subscribers are a capacity proxy. */
    ratingInputs?: {
      cpm: number | null;
      targetCpa: number | null;
      subscribers: number | null;
    };
  }>;
  sales: {
    sold: number;
    internal: number;
    external: number;
    averageCheck: number | null;
    repeatClients: number;
  } | null;
  /** Bot conversion of the period: join requests that came through the bot / all join
   * requests. `conversion` is a 0..1 ratio, null only when the period has no requests.
   * `since` (YYYY-MM-DD) is set when stored data starts after the period start. */
  botRequestConversion?: {
    total: number;
    bot: number;
    conversion: number | null;
    since: string | null;
  } | null;
};

export type DashboardPostcardFunnel = {
  change: number | null;
  /** Subscribers VP brought and that stayed (joined minus left). */
  vpRemaining: number | null;
  /** Change without VP inflow: natural drift of the channel. */
  naturalChange: number | null;
  viewsToRequests: number | null;
  requestsToRemaining: number | null;
  viewsToRemaining: number | null;
  vpLeftShare: number | null;
};

export type DashboardPostcardEvidence = {
  periodReport?: {
    postcardResult?: {
      pending: number | null;
      knownLinks: number;
      totalLinks: number;
      departures: number | null;
      difference: number | null;
      admitted: number | null;
      preliminary: boolean;
      complete: boolean;
      periodComplete: boolean;
      coverageComplete: boolean;
      availableFrom: string | null;
      through: string | null;
      observedDays: number;
      expectedDays: number;
      observedFrom: string | null;
      observedTo: string | null;
      promotions: Array<{ id: string; date: string; pending: number | null }>;
    };
    views: number | null;
    leads: number | null;
    left: number | null;
    cost: number | null;
    viewsEstimated: boolean;
    viewsEstimateHours: number | null;
    viewsReason: string | null;
    /** Posts the views sum is made of and all posts of the period; fewer counted means a partial sum. */
    viewsPostsCounted?: number | null;
    viewsPostsTotal?: number | null;
    leadsReason: string | null;
    leftReason: string | null;
    currency: string;
    costReason: string | null;
    costPerLead: number | null;
    costPerView: number | null;
    costPerThousandViews: number | null;
  };
  from: string;
  to: string;
  channels: Array<{
    id: string;
    title: string;
    isPostcard: boolean;
    startSubscribers: number | null;
    endSubscribers: number | null;
    botJoined: number | null;
    /** Telegram follower graph, complete days only. */
    departures?: number | null;
    botLeft: number | null;
    vpJoined: number | null;
    vpLeft: number | null;
    vpRequests: number | null;
    vpViews: number | null;
    /** Fewer counted than total means `vpViews` is a partial sum. */
    vpViewsPostsCounted?: number | null;
    vpViewsPostsTotal?: number | null;
    /** The sum uses a snapshot away from a period boundary. */
    vpViewsEstimated?: boolean;
    funnel: DashboardPostcardFunnel;
  }>;
};

export type DashboardComparison = {
  currency: string;
  accountingCurrency?: string;
  rateUnavailable?: boolean;
  periods: DashboardComparisonPeriod[];
  postcardTheory: {
    selected: DashboardPostcardEvidence;
  };
};
