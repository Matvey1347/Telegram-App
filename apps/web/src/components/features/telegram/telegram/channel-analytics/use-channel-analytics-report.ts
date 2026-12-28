"use client";

import {
  hasRenderableTelegramGraphItem,
  mtprotoGraphConfigs,
  normalizeStoredTelegramGraph,
  normalizeTelegramGraph,
} from "@/components/features/telegram/telegram/telegram-channel-graphs";
import { createElement, useMemo } from "react";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { type TelegramChannel } from "@/lib/api";
import {
  toNumber,
  adjustedPostViews,
  adjustedPostReactions,
  formatNumber,
  formatNullableNumber,
  formatPercent,
  hasNumericValue,
  hasPositiveValue,
  channelMetricTips,
} from "./channel-analytics-format";
import type { useChannelAnalyticsQueries } from "./use-channel-analytics-queries";
import { useUiText } from "@/i18n/ui-text";

type ReportQueries = Pick<
  ReturnType<typeof useChannelAnalyticsQueries>,
  | "postsData"
  | "inviteLinksData"
  | "campaignsData"
  | "data"
  | "channel"
  | "isLoading"
  | "isChannelLoading"
  | "audience"
  | "isAudienceLoading"
  | "financialSummary"
  | "isFinancialSummaryLoading"
  | "audienceSnapshots"
  | "settings"
>;
export function useChannelAnalyticsReport(id: string, queries: ReportQueries) {
  const tx = useUiText();
  const {
    postsData,
    inviteLinksData,
    campaignsData,
    data,
    channel,
    isLoading,
    isChannelLoading,
    audience,
    isAudienceLoading,
    financialSummary,
    isFinancialSummaryLoading,
    audienceSnapshots,
    settings,
  } = queries;
  const posts = useMemo(() => postsData?.items || [], [postsData?.items]);
  const visiblePosts = useMemo(
    () =>
      posts.filter(
        (post) =>
          String(post?.text || "").trim().length > 0 ||
          (post && "hasMedia" in post && Boolean(post.hasMedia)),
      ),
    [posts],
  );
  const inviteLinks = useMemo(
    () => inviteLinksData?.items || [],
    [inviteLinksData?.items],
  );
  const campaigns = useMemo(
    () => campaignsData?.items || [],
    [campaignsData?.items],
  );
  const latestSnapshot = data?.channelStatsSnapshot as
    | ({ syncedAt?: string; normalizedStats?: unknown } & Record<string, unknown>)
    | null
    | undefined;
  const mtprotoStats = latestSnapshot?.normalizedStats as
    | {
        graphs?: Record<string, unknown>;
        followers?: { current?: number | null };
      }
    | undefined;
  const mtprotoGraphs = useMemo(
    () =>
      mtprotoGraphConfigs
        .map((config) => {
          const chart =
            normalizeStoredTelegramGraph(
              data?.channelStatsPoints,
              config.key,
            ) || normalizeTelegramGraph(mtprotoStats?.graphs?.[config.key]);
          return {
            ...config,
            title: tx(config.title),
            chart,
          };
        })
        .filter(hasRenderableTelegramGraphItem),
    [data?.channelStatsPoints, mtprotoStats, tx],
  );
  const activeChannel = (channel || data?.channel) as
    | TelegramChannel
    | undefined;
  const isInitialPageLoading =
    (!data && isLoading) || (!activeChannel && isChannelLoading);
  const showAudiencePanelSkeleton = !audience && isAudienceLoading;
  const showFinancialPanelSkeleton =
    !financialSummary && isFinancialSummaryLoading;
  const ownViewsPerPost = Math.max(
    0,
    toNumber(activeChannel?.ownViewsPerPost ?? settings.ownViewsPerPost),
  );
  const ownReactionsPerPost = Math.max(
    0,
    toNumber(
      activeChannel?.ownReactionsPerPost ?? settings.ownReactionsPerPost,
    ),
  );

  const computed = useMemo(() => {
    const analyticsPosts = posts.filter(
      (post) => !post.excludeFromAnalytics,
    );
    const summaryPostsTotal = toNumber(data?.summary?.postsTotal);
    const telegramPostsStoredTotal = toNumber(
      data?.summary?.telegramPostsStoredTotal,
    );
    const summaryViewsTotal = toNumber(data?.summary?.viewsTotal);
    const summaryForwardsTotal = toNumber(data?.summary?.forwardsTotal);
    const summaryReactionsTotal = toNumber(data?.summary?.reactionsTotal);
    const summaryCommentsTotal = toNumber(data?.summary?.commentsTotal);
    const summaryInviteLinksCount = toNumber(data?.summary?.inviteLinksCount);
    const summaryCampaignsCount = toNumber(data?.summary?.campaignsCount);
    const summaryJoinedHistoricalByLinks = toNumber(
      data?.summary?.joinedHistoricalByLinks,
    );
    const summaryRequestedJoinsTotal = toNumber(
      data?.summary?.requestedJoinsTotal,
    );
    const hasLoadedPostMetrics = analyticsPosts.length > 0;
    const viewsTotal = hasLoadedPostMetrics
      ? analyticsPosts.reduce(
          (sum: number, post) => sum + toNumber(post.viewsCount),
          0,
        )
      : summaryViewsTotal;
    const forwardsTotal = hasLoadedPostMetrics
      ? analyticsPosts.reduce(
          (sum: number, post) => sum + toNumber(post.forwardsCount),
          0,
        )
      : summaryForwardsTotal;
    const reactionsTotal = hasLoadedPostMetrics
      ? analyticsPosts.reduce(
          (sum: number, post) => sum + toNumber(post.reactionsCount),
          0,
        )
      : summaryReactionsTotal;
    const adjustedViewsTotal = hasLoadedPostMetrics
      ? analyticsPosts.reduce(
          (sum: number, post) =>
            sum + adjustedPostViews(post, ownViewsPerPost),
          0,
        )
      : summaryViewsTotal;
    const adjustedReactionsTotal = hasLoadedPostMetrics
      ? analyticsPosts.reduce(
          (sum: number, post) =>
            sum + adjustedPostReactions(post, ownReactionsPerPost),
          0,
        )
      : summaryReactionsTotal;
    const commentsTotal = hasLoadedPostMetrics
      ? analyticsPosts.reduce(
          (sum: number, post) => sum + toNumber(post.commentsCount),
          0,
        )
      : summaryCommentsTotal;
    const viewedPosts = analyticsPosts.filter(
      (post) => adjustedPostViews(post, ownViewsPerPost) > 0,
    );
    const eligiblePosts = analyticsPosts.filter((post) => {
      const ageMs = Date.now() - new Date(post.postDate).getTime();
      return (
        ageMs >= 24 * 3600 * 1000 &&
        ageMs <= 30 * 24 * 3600 * 1000 &&
        adjustedPostViews(post, ownViewsPerPost) > 0
      );
    });
    const subscribers =
      toNumber(data?.channel?.currentSubscribersCount) ||
      toNumber(mtprotoStats?.followers?.current) ||
      toNumber(data?.summary?.subscribersCurrent);
    const effectivePostsCount = hasLoadedPostMetrics
      ? analyticsPosts.length
      : summaryPostsTotal;
    const averagePostViews = viewedPosts.length
      ? adjustedViewsTotal / viewedPosts.length
      : effectivePostsCount > 0
        ? adjustedViewsTotal / effectivePostsCount
        : null;
    const averageEligibleViews = eligiblePosts.length
      ? eligiblePosts.reduce(
          (sum: number, post) =>
            sum + adjustedPostViews(post, ownViewsPerPost),
          0,
        ) / eligiblePosts.length
      : null;
    const err =
      subscribers > 0 && averageEligibleViews != null
        ? (averageEligibleViews / subscribers) * 100
        : null;
    const reactionRate =
      adjustedViewsTotal > 0
        ? (adjustedReactionsTotal / adjustedViewsTotal) * 100
        : null;
    const forwardRate =
      viewsTotal > 0 ? (forwardsTotal / viewsTotal) * 100 : null;
    const joinedFromLinks = inviteLinks.length
      ? inviteLinks.reduce(
          (sum: number, link) =>
            sum + toNumber(link.joinedCount) + toNumber(link.requestedCount),
          0,
        )
      : summaryJoinedHistoricalByLinks + summaryRequestedJoinsTotal;
    return {
      subscribers,
      postsCount: telegramPostsStoredTotal,
      viewsTotal,
      adjustedViewsTotal,
      forwardsTotal,
      reactionsTotal,
      adjustedReactionsTotal,
      commentsTotal,
      averagePostViews,
      averageEligibleViews,
      err,
      reactionRate,
      forwardRate,
      joinedFromLinks,
      inviteLinksCount: inviteLinks.length || summaryInviteLinksCount,
      campaignsCount: campaigns.length || summaryCampaignsCount,
      ownReactionsPerPost,
      ownViewsPerPost,
      analyticsPostsCount: analyticsPosts.length || summaryPostsTotal,
      eligiblePostsCount: eligiblePosts.length,
    };
  }, [
    campaigns,
    data?.channel?.currentSubscribersCount,
    data?.summary?.campaignsCount,
    data?.summary?.commentsTotal,
    data?.summary?.forwardsTotal,
    data?.summary?.inviteLinksCount,
    data?.summary?.joinedHistoricalByLinks,
    data?.summary?.postsTotal,
    data?.summary?.telegramPostsStoredTotal,
    data?.summary?.reactionsTotal,
    data?.summary?.requestedJoinsTotal,
    data?.summary?.subscribersCurrent,
    data?.summary?.viewsTotal,
    inviteLinks,
    mtprotoStats?.followers?.current,
    ownReactionsPerPost,
    ownViewsPerPost,
    posts,
  ]);
  const statCards = [
    {
      key: "subscribers",
      show: hasPositiveValue(computed.subscribers),
      title: tx("Subscribers"),
      value: formatNumber(computed.subscribers),
      hint: tx("Latest channel value"),
    },
    {
      key: "posts",
      show: true,
      title: tx("Telegram posts"),
      value: formatNumber(computed.postsCount),
      hint: tx("Stored from Telegram"),
    },
    {
      key: "views",
      show: hasPositiveValue(computed.viewsTotal),
      title: tx("Total Views"),
      value: formatNumber(computed.viewsTotal),
      hint: tx("Sum from post metrics"),
    },
    {
      key: "avgViews",
      show: hasNumericValue(computed.averagePostViews),
      title: tx("Average Views"),
      value: formatNullableNumber(computed.averagePostViews),
      hint: tx("Posts with views > 0"),
    },
    {
      key: "err",
      show: hasNumericValue(computed.err),
      title: "ERR",
      value: formatPercent(computed.err, 2),
      hint: tx("Eligible posts: {count}", { count: computed.eligiblePostsCount }),
      tip: tx(channelMetricTips.err),
    },
    {
      key: "reactions",
      show: hasPositiveValue(computed.adjustedReactionsTotal),
      title: tx("Reactions"),
      value: formatNumber(computed.adjustedReactionsTotal),
      hint: tx("Rate: {value}", { value: formatPercent(computed.reactionRate, 2) }),
      tip: tx(channelMetricTips.reactions),
    },
    {
      key: "forwards",
      show: hasPositiveValue(computed.forwardsTotal),
      title: tx("Forwards"),
      value: formatNumber(computed.forwardsTotal),
      hint: tx("Rate: {value}", { value: formatPercent(computed.forwardRate, 2) }),
    },
    {
      key: "joined",
      show: hasPositiveValue(computed.joinedFromLinks),
      title: tx("Joined From Links"),
      value: formatNumber(computed.joinedFromLinks),
      hint: tx("Invite-link usage"),
    },
    {
      key: "cpa",
      show: hasNumericValue(financialSummary?.avgCpa),
      title: tx("Campaign CPA"),
      value: createElement(DisplayMoneyAmount, {
        compact: false,
        money: financialSummary?.displayMoney?.avgCpa ?? {
          amount: String(financialSummary?.avgCpa ?? 0),
          currency: financialSummary?.currency || activeChannel?.kpiCurrency || "USD",
        },
      }),
      hint: tx("Spend / joined from links"),
      tip: tx(channelMetricTips.cpa),
    },
    {
      key: "comments",
      show: hasPositiveValue(computed.commentsTotal),
      title: tx("Comments"),
      value: formatNumber(computed.commentsTotal),
      hint: tx("Post comments"),
    },
    {
      key: "inviteLinks",
      show: computed.inviteLinksCount > 0,
      title: tx("Invite Links"),
      value: formatNumber(computed.inviteLinksCount),
      hint: tx("Imported invite links"),
    },
    {
      key: "campaigns",
      show: computed.campaignsCount > 0,
      title: tx("Campaigns"),
      value: formatNumber(computed.campaignsCount),
      hint: tx("Attributed campaign rows"),
    },
  ].filter((card) => card.show);

  const topInviteLinks = useMemo(
    () =>
      [...inviteLinks].sort(
        (a, b) =>
          toNumber(b.joinedCount) +
          toNumber(b.requestedCount) -
          toNumber(a.joinedCount) -
          toNumber(a.requestedCount),
      ),
    [inviteLinks],
  );
  const campaignRows = useMemo(
    () =>
      campaigns.filter((campaign) => {
        const linkedChannelId =
          campaign.telegramChannelId ||
          campaign.ownTelegramChannelId ||
          campaign.telegramChannel?.id;
        return !linkedChannelId || linkedChannelId === id;
      }),
    [campaigns, id],
  );
  const hasAudienceChart = audienceSnapshots.some(
    (snapshot) =>
      snapshot.subscribersCount != null ||
      snapshot.activeSubscribersEstimate != null,
  );

  return {
    activeChannel,
    computed,
    visiblePosts,
    latestSnapshot,
    mtprotoStats,
    mtprotoGraphs,
    isInitialPageLoading,
    showAudiencePanelSkeleton,
    showFinancialPanelSkeleton,
    ownViewsPerPost,
    ownReactionsPerPost,
    statCards,
    topInviteLinks,
    campaignRows,
    hasAudienceChart,
  };
}
