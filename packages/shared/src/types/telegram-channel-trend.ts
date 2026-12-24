/** The last available count, or null if none is known. */
export type TelegramPendingJoinRequestsCount = number | null;

export type TelegramChannelTrendMetric = {
  current: number;
  previous: number;
  absoluteChange: number;
  percentChange: number | null;
};

export type TelegramChannelAudienceTrend = {
  periodDays: number;
  currentAt: string;
  baselineAt: string;
  metrics: {
    subscribers: TelegramChannelTrendMetric | null;
    pendingJoinRequests?: TelegramChannelTrendMetric | null;
    reach: TelegramChannelTrendMetric | null;
    reactions: TelegramChannelTrendMetric | null;
  };
};

export type TelegramChannelPerformanceHistoryPoint = {
  date: string;
  subscribers: number | null;
  averageViews: number | null;
  averageReactions: number | null;
  postsPublished: number | null;
  invested: number;
  revenue: number;
  paybackPercent: number | null;
  adsLeft: number | null;
};

export type TelegramChannelPerformanceHistoryRange =
  | "1d"
  | "7d"
  | "30d"
  | "90d"
  | "all";

export type TelegramChannelPerformanceHistory = {
  range: TelegramChannelPerformanceHistoryRange;
  periodDays: 1 | 7 | 30 | 90 | null;
  currency: string;
  points: TelegramChannelPerformanceHistoryPoint[];
  comparisonPoint: {
    date: string;
    subscribers: number | null;
    averageViews: number | null;
    averageReactions: number | null;
  } | null;
};

export type TelegramChannelPeriodStats = {
  from: string;
  to: string;
  /** Average views per post at 24/48/72h; null when no post was counted. */
  reach: { avg24h: number | null; avg48h: number | null; avg72h: number | null };
  /** Subscribers at the period edges; change is null when either is unknown. */
  subscribers: { start: number | null; end: number | null; change: number | null };
  /** Purchase (ad campaign) invite links admitted people in this period. */
  hadPurchaseInflow: boolean;
  purchaseJoined: number;
  /** All people who left in the period. */
  unsubscribed: number;
  /** Left within 72h of joining through a purchase link: the inflow outflow. */
  inflowUnsubscribed: number;
  /** Unsubscribes without the inflow ones. */
  naturalUnsubscribed: number;
  /** Subscribers change without the net purchase inflow; null if unknown. */
  naturalChange: number | null;
  hasData: boolean;
};

export type TelegramChannelPeriodComparison = {
  current: TelegramChannelPeriodStats;
  previous: TelegramChannelPeriodStats;
  /** False when the previous period had no data: no deltas are shown. */
  previousAvailable: boolean;
  deltas: {
    reach24hPercent: number | null;
    reach48hPercent: number | null;
    reach72hPercent: number | null;
    subscribersChangeDelta: number | null;
    unsubscribedDelta: number | null;
    naturalUnsubscribedDelta: number | null;
  };
  /** Natural change >= 0: the channel holds and grows on its own. */
  retainable: boolean | null;
};
