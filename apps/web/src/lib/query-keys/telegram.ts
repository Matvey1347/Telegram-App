export const telegramAdSalesKeys = {
  leadRotation: (workspaceId: string | undefined, query: string, selectedId?: string | null) => ["telegram-ad-sales", "lead-rotation", workspaceId ?? "", query, selectedId ?? ""] as const,
  workspaceSettings: () => ["telegram-ad-sales", "workspace-settings"] as const,
  campaignTrackingRoot: (saleId: string) => ["telegram-ad-sales", "campaign-tracking", saleId] as const,
  campaignTracking: (saleId: string, workspaceId: string | undefined) =>
    [...telegramAdSalesKeys.campaignTrackingRoot(saleId), workspaceId] as const,
};

export const telegramChannelKeys = {
  all: ["telegram-channels"] as const,
  root: ["telegram-channels"] as const,
  // Purpose-built read models deliberately have separate key families.
  lists: () => ["telegram-channels", "list"] as const,
  cardLists: () => ["telegram-channels", "lifecycle-list"] as const,
  list: (archived?: boolean, owned?: boolean) =>
    ["telegram-channels", "list", archived ?? "all", owned ?? "all"] as const,
  lifecycleList: (lifecycle: "active" | "archive", owned?: boolean, displayCurrency?: string) =>
    ["telegram-channels", "lifecycle-list", lifecycle, owned ?? "all", ...(displayCurrency ? [displayCurrency] : [])] as const,
  details: () => ["telegram-channels", "detail"] as const,
  /** Mutation key: the channels that are being deleted right now. */
  deletion: () => ["telegram-channels", "delete"] as const,
  select: (params?: {
    canPostMessagesOnly?: boolean;
    owned?: boolean;
  }) =>
    [
      "telegram-channels",
      "select",
      params?.canPostMessagesOnly ?? null,
      params?.owned ?? null,
    ] as const,
  selects: () => ["telegram-channels", "select"] as const,
  /** `cost`: whether the reader may see AI prices, so an answer with them is never reused without the right. */
  publicationSummary: (cost: boolean) => ["telegram-channels", "publication-summary", cost] as const,
  detail: (channelId: string) =>
    ["telegram-channels", "detail", channelId] as const,
  analyticsRoot: () => ["telegram-channel-analytics"] as const,
  analytics: (channelId: string) =>
    ["telegram-channel-analytics", channelId] as const,
  analyticsSources: (channelId?: string) =>
    channelId
      ? (["telegram-channel-analytics-sources", channelId] as const)
      : (["telegram-channel-analytics-sources"] as const),
  audience: (channelId: string) =>
    ["telegram-channel-audience", channelId] as const,
  audienceSnapshots: (channelId: string) =>
    ["telegram-channel-audience-snapshots", channelId] as const,
  performanceHistory: (
    channelId: string,
    range: import("@telegram-system/shared").TelegramChannelPerformanceHistoryRange,
  ) => ["telegram-channel-performance-history", channelId, range] as const,
  periodComparison: (channelId: string) =>
    ["telegram-channel-period-comparison", channelId] as const,
  financialSummaries: () => ["telegram-channel-financial-summary"] as const,
  financialSummary: (channelId: string, displayCurrency?: string) =>
    ["telegram-channel-financial-summary", channelId, ...(displayCurrency ? [displayCurrency] : [])] as const,
  trafficAttributions: () => ["telegram-channel-traffic-attribution"] as const,
  trafficAttribution: (channelId: string) =>
    ["telegram-channel-traffic-attribution", channelId] as const,
  inviteLinks: (channelId: string) =>
    ["telegram-channel-invite-links", channelId] as const,
  inviteLinkInitial: (
    channelId: string,
    selectedId?: string | null,
    selectedIds: string[] = [],
  ) =>
    [
      "telegram-channel-invite-links",
      channelId,
      "initial",
      selectedId ?? null,
      [...selectedIds].sort(),
    ] as const,
  inviteLinkOptions: (
    channelId: string,
    params?: {
      availableForCampaignId?: string;
      all?: boolean;
      search?: string;
    },
  ) =>
    [
      "telegram-channel-invite-links",
      channelId,
      "options",
      params?.availableForCampaignId ?? null,
      params?.all ?? false,
      params?.search ?? null,
    ] as const,
  inviteLinksPage: (
    channelId: string,
    page: number,
    pageSize: number,
    search: string,
  ) =>
    [
      "telegram-channel-invite-links",
      channelId,
      page,
      pageSize,
      search,
    ] as const,
  sources: () => ["telegram-channel-sources"] as const,
  inviteLinkAccounts: (channelId: string) =>
    ["telegram-channel-sources", channelId, "invite-link-accounts"] as const,
  sourceChannels: () => ["telegram-source-channels"] as const,
  publishingCapabilities: () => ["telegram-publishing-capabilities"] as const,
  campaigns: (channelId: string) =>
    ["telegram-channel-campaigns", channelId] as const,
  campaignsPage: (
    channelId: string,
    page: number,
    pageSize: number,
    search: string,
  ) =>
    ["telegram-channel-campaigns", channelId, page, pageSize, search] as const,
};

export const telegramAiPostingKeys = {
  costs: (channelId: string) => ["telegram-ai-posting", channelId, "costs"] as const,
  autopilot: (channelId: string) => ["telegram-ai-posting", channelId, "autopilot"] as const,
  settings: (channelId: string) => ["telegram-ai-posting", channelId] as const,
  sourceChannels: (channelId: string) =>
    ["telegram-ai-posting", channelId, "source-channels"] as const,
  analytics: (channelId: string, from: string, to: string) =>
    ["telegram-ai-posting-analytics", channelId, from, to] as const,
  performance: (channelId: string, days: number) =>
    ["telegram-ai-posting-performance", channelId, days] as const,
};

export const telegramChannelNetworkKeys = {
  /** Key prefixes of the details, sources and history of one network, or of all. */
  reads: (networkId?: string) => {
    const id = networkId ? [networkId] : [];
    return [
      ["telegram-channel-network", ...id],
      ["telegram-channel-network-traffic-attribution", ...id],
      ["telegram-channel-network-performance-history", ...id],
    ];
  },
  trafficAttribution: (networkId: string) =>
    ["telegram-channel-network-traffic-attribution", networkId] as const,
  performanceHistory: (
    networkId: string,
    range: import("@telegram-system/shared").TelegramChannelPerformanceHistoryRange,
  ) =>
    ["telegram-channel-network-performance-history", networkId, range] as const,
};

export const telegramPostKeys = {
  /** The lists, or the calendars, of managed posts of every channel. */
  managedRoot: () => ["telegram-managed-posts"] as const,
  managedCalendarRoot: () => ["telegram-managed-posts-calendar"] as const,
  managedLists: (channelId: string) =>
    ["telegram-managed-posts", channelId, "list"] as const,
  managedList: (
    channelId: string,
    params: {
      page?: number;
      pageSize?: number;
      status?: string;
      search?: string;
      all?: boolean;
      autopilotRunId?: string;
    },
  ) => [...telegramPostKeys.managedLists(channelId), params] as const,
  managedDetail: (channelId: string, postId: string) =>
    ["telegram-managed-posts", channelId, "detail", postId] as const,
  managedCalendar: (channelId: string) =>
    ["telegram-managed-posts-calendar", channelId] as const,
  managedHistories: (channelId: string) =>
    ["telegram-managed-post-history", channelId] as const,
  managedSendCheck: (channelId: string, postId: string) =>
    ["telegram-managed-post-send-check", channelId, postId] as const,
  managedHistory: (channelId: string, postId: string) =>
    ["telegram-managed-post-history", channelId, postId] as const,
  plannerFormats: (channelId: string) =>
    ["telegram-managed-posts-calendar-planner-formats", channelId] as const,
  plannerSlots: (channelId: string) =>
    ["telegram-managed-posts-calendar-planner-slots", channelId] as const,
  linkTargets: (channelId: string) =>
    ["telegram-managed-post-link-targets", channelId] as const,
  channelPosts: (channelId: string) =>
    ["telegram-channel-posts", channelId] as const,
  channelPostsPage: (
    channelId: string,
    page: number,
    pageSize: number,
    search: string,
  ) => ["telegram-channel-posts", channelId, page, pageSize, search] as const,
  postGroups: (channelId: string) => ["post-groups", channelId] as const,
  /** An opened group with its posts, of every channel. */
  postGroupRoot: () => ["post-group"] as const,
};

export const telegramPublicationScheduleKeys = {
  all: () => ["telegram-publication-schedules"] as const,
  lists: (timezone: string) =>
    [...telegramPublicationScheduleKeys.all(), "list", timezone] as const,
  assignment: (channelId: string) =>
    [
      ...telegramPublicationScheduleKeys.all(),
      "assignment",
      channelId,
    ] as const,
  occurrences: (channelId: string, range: { from: string; to: string }) =>
    [
      ...telegramPublicationScheduleKeys.all(),
      "occurrences",
      channelId,
      range,
    ] as const,
  occurrencesRoot: () =>
    [...telegramPublicationScheduleKeys.all(), "occurrences"] as const,
  occurrencesByChannels: (
    channelIds: string[],
    range: { from: string; to: string },
  ) =>
    [
      ...telegramPublicationScheduleKeys.all(),
      "occurrences-by-channels",
      [...channelIds].sort(),
      range,
    ] as const,
  occurrencesByChannelsRoot: () =>
    [
      ...telegramPublicationScheduleKeys.all(),
      "occurrences-by-channels",
    ] as const,
  calendarRoot: () =>
    [...telegramPublicationScheduleKeys.all(), "calendar"] as const,
  adTop: (workspaceId: string, channelId: string, at: string) =>
    [...telegramPublicationScheduleKeys.calendarRoot(), "ad-top", workspaceId, channelId, at] as const,
  postsUnderTops: (workspaceId: string, ads: { channelId: string; at: string; minutes: number }[]) =>
    [...telegramPublicationScheduleKeys.calendarRoot(), "posts-under-tops", workspaceId, ads] as const,
  dashboard: (workspaceId: string, ids: string[], range: { from: string; to: string }) =>
    [...telegramPublicationScheduleKeys.calendarRoot(), "dashboard", workspaceId, [...ids].sort(), range] as const,
  calendar: (
    scheduleId: string,
    range: { from: string; to: string; displayCurrency?: string },
    workspaceId = "",
  ) =>
    workspaceId
      ? ([
          ...telegramPublicationScheduleKeys.calendarRoot(),
          scheduleId,
          range,
          workspaceId,
        ] as const)
      : ([
          ...telegramPublicationScheduleKeys.calendarRoot(),
          scheduleId,
          range,
        ] as const),
};

export const telegramContentHypothesisKeys = {
  list: (channelId: string) =>
    ["telegram-content-hypotheses", channelId, "list"] as const,
  postOptions: (channelId: string) =>
    ["telegram-content-hypotheses", channelId, "post-options"] as const,
};

export const telegramAccountKeys = {
  accounts: () => ["telegram-user-accounts"] as const,
  bots: () => ["telegram-bots"] as const,
  configuredBots: () => ["telegram-bots", "configured"] as const,
  configuredFinanceUsers: (environment: "LOCAL" | "PRODUCTION") =>
    ["telegram-bots", "configured", "finance-users", environment] as const,
  botChannels: (botId: string) => ["telegram-bots", botId, "channels"] as const,
};

export const telegramSystemBotKeys = {
  root: ["telegram-system-bot"] as const,
  connection: () => ["telegram-system-bot", "connection"] as const,
  notificationGroup: (workspaceId: string) =>
    ["telegram-system-bot", "notification-group", workspaceId] as const,
  notificationAccount: (workspaceId: string) =>
    ["telegram-system-bot", "notification-account", workspaceId] as const,
  subscriptions: (workspaceId: string) =>
    ["telegram-system-bot", "subscriptions", workspaceId] as const,
  linkPreview: (token: string) =>
    ["telegram-system-bot", "link-preview", token] as const,
};

export const networkKeys = {
  list: (displayCurrency?: string) => ["telegram-channel-networks", ...(displayCurrency ? ["display", displayCurrency] : [])] as const,
  options: () => ["telegram-channel-networks", "options"] as const,
  detail: (networkId: string, displayCurrency?: string) =>
    ["telegram-channel-network", networkId, ...(displayCurrency ? [displayCurrency] : [])] as const,
};
