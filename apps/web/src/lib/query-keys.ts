import type { CreativeSection } from "@telegram-system/shared";

export const authKeys = {
  root: ["auth"] as const,
  me: () => ["auth", "me"] as const,
};

export const workspaceKeys = {
  workspaces: () => ["workspaces"] as const,
  members: () => ["workspace-members"] as const,
  membersSelect: () => ["workspace-members", "select"] as const,
  roles: () => ["workspace-roles"] as const,
  role: (roleId: string) => ["workspace-roles", roleId] as const,
  roleRegistry: () => ["workspace-roles", "registry"] as const,
  telegramCustomEmojiPacks: () =>
    ["workspace", "telegram-custom-emoji-packs"] as const,
};

export const workspaceCreativeKeys = {
  list: (workspaceId: string, section: CreativeSection) =>
    ["workspace-creatives", workspaceId, "list", section] as const,
  detail: (workspaceId: string, id: string | null) =>
    ["workspace-creatives", workspaceId, "detail", id] as const,
};

export const currencyKeys = {
  settings: () => ["currency-settings"] as const,
  rates: () => ["currency-rates"] as const,
  latestRates: () => ["currency-rates-latest"] as const,
};

export const crossPromotionDirectOperationKeys = {
  history: (workspaceId: string, actorId: string) =>
    ["cross-promotion-direct-operations", workspaceId, actorId, "history"] as const,
  detail: (workspaceId: string, actorId: string, id: string) =>
    ["cross-promotion-direct-operations", workspaceId, actorId, "detail", id] as const,
};

export const accountKeys = {
  me: () => ["account-me"] as const,
  shell: () => ["account-shell"] as const,
  accounts: () => ["accounts"] as const,
  balanceTotals: () => ["accounts", "balance-totals"] as const,
  investments: () => ["investments"] as const,
  transactions: () => ["transactions"] as const,
};

export const memberFinanceKeys = {
  all: () => ["member-finance"] as const,
  summaries: () => ["member-finance", "summaries"] as const,
  detail: (memberId: string) => ["member-finance", "detail", memberId] as const,
  investmentTransactions: (memberId: string) =>
    ["member-finance", "investment-transactions", memberId] as const,
};

export const telegramAdSalesKeys = {
  workspaceSettings: () => ["telegram-ad-sales", "workspace-settings"] as const,
};

export const dashboardKeys = {
  comparison: (dateFrom: string, dateTo: string) =>
    ["dashboard-summary", "comparison", dateFrom, dateTo, "v2"] as const,
  theoryEvidence: (dateFrom: string, dateTo: string) =>
    ["dashboard-summary", "theory-evidence", dateFrom, dateTo, "v1"] as const,
  theories: () => ["dashboard-theories"] as const,
  summary: (
    rangeMode?: string,
    dateFrom?: string | null,
    dateTo?: string | null,
  ) =>
    rangeMode
      ? ([
          "dashboard-summary",
          rangeMode,
          dateFrom ?? null,
          dateTo ?? null,
          // The persisted report now uses channel subscriber totals and VP arrivals.
          "v6",
        ] as const)
      : (["dashboard-summary"] as const),
};

export const telegramChannelKeys = {
  all: ["telegram-channels"] as const,
  root: ["telegram-channels"] as const,
  // Purpose-built read models deliberately have separate key families.
  lists: () => ["telegram-channels", "list"] as const,
  cardLists: () => ["telegram-channels", "lifecycle-list"] as const,
  list: (archived?: boolean, owned?: boolean) =>
    ["telegram-channels", "list", archived ?? "all", owned ?? "all"] as const,
  lifecycleList: (lifecycle: "active" | "test" | "archive", owned?: boolean) =>
    ["telegram-channels", "lifecycle-list", lifecycle, owned ?? "all"] as const,
  details: () => ["telegram-channels", "detail"] as const,
  select: (params?: {
    canPostMessagesOnly?: boolean;
    owned?: boolean;
    includeTest?: boolean;
  }) =>
    [
      "telegram-channels",
      "select",
      params?.canPostMessagesOnly ?? null,
      params?.owned ?? null,
      params?.includeTest ?? null,
    ] as const,
  selects: () => ["telegram-channels", "select"] as const,
  manualSyncOperations: (workspaceId: string, actorId: string, channelId?: string | null) =>
    ["telegram-channels", "manual-sync-operations", workspaceId, actorId, ...(channelId ? [channelId] : [])] as const,
  publicImportOperations: (workspaceId: string, actorId: string) =>
    ["telegram-channels", "public-import-operations", workspaceId, actorId] as const,
  privateImportOperations: (workspaceId: string, actorId: string) =>
    ["telegram-channels", "private-import-operations", workspaceId, actorId] as const,
  mixedImportOperations: (workspaceId: string, actorId: string) =>
    ["telegram-channels", "mixed-import-operations", workspaceId, actorId] as const,
  inviteLinkOperations: (workspaceId: string, actorId: string, channelId: string | null) =>
    ["telegram-channels", "invite-link-operations", workspaceId, actorId, channelId] as const,
  detail: (channelId: string) =>
    ["telegram-channels", "detail", channelId] as const,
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
  financialSummary: (channelId: string) =>
    ["telegram-channel-financial-summary", channelId] as const,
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
  trafficAttribution: (networkId: string) =>
    ["telegram-channel-network-traffic-attribution", networkId] as const,
  performanceHistory: (
    networkId: string,
    range: import("@telegram-system/shared").TelegramChannelPerformanceHistoryRange,
  ) =>
    ["telegram-channel-network-performance-history", networkId, range] as const,
};

export const telegramPostKeys = {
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
    },
  ) => [...telegramPostKeys.managedLists(channelId), params] as const,
  managedDetail: (channelId: string, postId: string) =>
    ["telegram-managed-posts", channelId, "detail", postId] as const,
  managedCalendar: (channelId: string) =>
    ["telegram-managed-posts-calendar", channelId] as const,
  managedHistories: (channelId: string) =>
    ["telegram-managed-post-history", channelId] as const,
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
  rescheduleOperations: (channelId: string, workspaceId: string, actorId: string) =>
    ["telegram-managed-posts", channelId, "reschedule-operations", workspaceId, actorId] as const,
  nativeRescheduleOperations: (channelId: string, postId: string, workspaceId: string, actorId: string) =>
    ["telegram-managed-posts", channelId, "native-reschedule", postId, workspaceId, actorId] as const,
  draftImportOperations: (channelId: string, workspaceId: string, actorId: string) =>
    ["telegram-managed-posts", channelId, "draft-import-operations", workspaceId, actorId] as const,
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
  calendar: (scheduleId: string, range: { from: string; to: string }) =>
    [
      ...telegramPublicationScheduleKeys.calendarRoot(),
      scheduleId,
      range,
    ] as const,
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

export const adCampaignKeys = {
  root: ["ad-campaigns"] as const,
  list: () => ["ad-campaigns"] as const,
  admissionViewAnalytics: (campaignId?: string) =>
    ["ad-campaign-admission-view-analytics", campaignId] as const,
  inviteLinkWindows: (campaignId?: string) => ["ad-campaign-invite-windows", campaignId] as const,
  inviteLinkHistory: (campaignId?: string) =>
    ["campaign-invite-link-history", campaignId] as const,
};

export const mutualPromotionFolderKeys = {
  all: ["mutual-promotion-folders"] as const,
  lists: () => ["mutual-promotion-folders", "list"] as const,
  activationHistory: (workspaceId: string, actorId: string) =>
    ["mutual-promotion-activation-operations", workspaceId, actorId, "history"] as const,
  activationDetail: (workspaceId: string, actorId: string, id: string) =>
    ["mutual-promotion-activation-operations", workspaceId, actorId, "detail", id] as const,
  inviteOptionsRoot: () =>
    ["mutual-promotion-folders", "invite-options"] as const,
  list: (params?: { page?: number; pageSize?: number; status?: string }) =>
    ["mutual-promotion-folders", "list", params ?? {}] as const,
  detail: (folderId: string) =>
    ["mutual-promotion-folders", "detail", folderId] as const,
  inviteOptions: (input: {
    folderId?: string;
    channelIds: string[];
    startsAt?: string;
    endsAt: string;
    initial?: boolean;
  }) =>
    [
      ...mutualPromotionFolderKeys.inviteOptionsRoot(),
      input.folderId ?? null,
      input.channelIds,
      input.startsAt ?? null,
      input.endsAt,
      input.initial ?? false,
    ] as const,
};

export const networkKeys = {
  list: () => ["telegram-channel-networks"] as const,
  options: () => ["telegram-channel-networks", "options"] as const,
  detail: (networkId: string) =>
    ["telegram-channel-network", networkId] as const,
};

export const scheduledTaskKeys = {
  root: ["scheduled-tasks"] as const,
  list: () => ["scheduled-tasks"] as const,
  runs: (taskKey: string) => ["scheduled-tasks", taskKey, "runs"] as const,
};

export const operationsNotificationKeys = {
  root: (workspaceId: string) =>
    ["operations-notifications", workspaceId] as const,
  list: (workspaceId: string) =>
    [...operationsNotificationKeys.root(workspaceId), "list"] as const,
  unread: (workspaceId: string) =>
    [...operationsNotificationKeys.root(workspaceId), "unread"] as const,
  preferences: (workspaceId: string) =>
    [...operationsNotificationKeys.root(workspaceId), "preferences"] as const,
  pushConfig: (workspaceId: string) =>
    [...operationsNotificationKeys.root(workspaceId), "push-config"] as const,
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

export const telegramPostBatchKeys = {
  all: ["telegram-post-batches"] as const,
  lists: (scope: { workspaceId: string; actorId: string }) =>
    ["telegram-post-batches", scope.workspaceId, scope.actorId, "list"] as const,
  list: (scope: { workspaceId: string; actorId: string }, params: { page: number; pageSize: number }) =>
    [...telegramPostBatchKeys.lists(scope), params] as const,
  detail: (scope: { workspaceId: string; actorId: string }, batchId: string) =>
    ["telegram-post-batches", scope.workspaceId, scope.actorId, "detail", batchId] as const,
  deliveriesRoot: (scope: { workspaceId: string; actorId: string }, batchId: string) =>
    [...telegramPostBatchKeys.detail(scope, batchId), "deliveries"] as const,
  deliveries: (scope: { workspaceId: string; actorId: string }, batchId: string, params: { page: number; pageSize: number }) =>
    [...telegramPostBatchKeys.deliveriesRoot(scope, batchId), params] as const,
  dispatchHistory: (scope: { workspaceId: string; actorId: string }) =>
    ["telegram-post-batches", scope.workspaceId, scope.actorId, "dispatch-history"] as const,
  dispatchReceipt: (scope: { workspaceId: string; actorId: string }, operationId: string) =>
    ["telegram-post-batches", scope.workspaceId, scope.actorId, "dispatch-receipt", operationId] as const,
};

export const memberKeys = workspaceKeys;

export const botBillingKeys = {
  workspaceProviders: () => ["bot-billing", "workspace", "providers"] as const,
  root: (botId: string) => ["bot-billing", botId] as const,
  overview: (botId: string, environment = "PRODUCTION") =>
    ["bot-billing", botId, "overview", environment] as const,
  analytics: (botId: string) => ["bot-billing", botId, "analytics"] as const,
  plans: (botId: string) => ["bot-billing", botId, "plans"] as const,
  coupons: (botId: string) => ["bot-billing", botId, "coupons"] as const,
  subscribers: (botId: string, filters: Record<string, unknown>) =>
    ["bot-billing", botId, "subscribers", filters] as const,
  users: (botId: string, filters: Record<string, unknown>) =>
    ["bot-billing", botId, "users", filters] as const,
  providers: (botId: string) => ["bot-billing", botId, "providers"] as const,
  financeAi: (botId: string) => ["bot-billing", botId, "finance-ai"] as const,
  workspaceFinanceAi: () => ["bot-billing", "workspace", "finance-ai"] as const,
};

export const botAdsKeys = {
  placementPromos: (workspaceId: string, botId: string, environment: string) =>
    ["bot-ads", workspaceId, botId, environment, "placement-promos"] as const,
  channels: (workspaceId: string, botId: string, environment: string, kind: string) =>
    ["bot-ads", workspaceId, botId, environment, "channels", kind] as const,
  promos: (workspaceId: string, botId: string, environment: string) =>
    ["bot-ads", workspaceId, botId, environment, "promos"] as const,
  links: (workspaceId: string, botId: string, environment: string) =>
    ["bot-ads", workspaceId, botId, environment, "links"] as const,
};

export const publicationNotificationKeys = {
  settings: (workspaceId: string) => ["publication-notifications", workspaceId, "settings"] as const,
  preview: (workspaceId: string, channelId: string) => ["publication-notifications", workspaceId, "preview", channelId] as const,
};
