export {
  telegramAdSalesKeys,
  telegramChannelKeys,
  telegramAiPostingKeys,
  telegramChannelNetworkKeys,
  telegramPostKeys,
  telegramPublicationScheduleKeys,
  telegramContentHypothesisKeys,
  telegramAccountKeys,
  telegramSystemBotKeys,
} from "./query-keys/telegram";

export const authKeys = {
  root: ["auth"] as const,
  me: () => ["auth", "me"] as const,
};

export { memberKeys, workspaceCreativeKeys, workspaceJobKeys, workspaceKeys } from "./query-keys/workspace";

export const currencyKeys = {
  settings: () => ["currency-settings"] as const,
  rates: () => ["currency-rates"] as const,
  latestRates: () => ["currency-rates-latest"] as const,
};

export const accountKeys = {
  me: () => ["account-me"] as const,
  shell: () => ["account-shell"] as const,
  accounts: () => ["accounts"] as const,
  balanceTotals: () => ["accounts", "balance-totals"] as const,
  accountPage: (filters: object, displayCurrency?: string) =>
    [...accountKeys.accounts(), "overview", filters, displayCurrency] as const,
  balanceTotal: (scope: string, displayCurrency?: string) =>
    [...accountKeys.balanceTotals(), scope, displayCurrency] as const,
  investments: () => ["investments"] as const,
  transactions: () => ["transactions"] as const,
  transactionPage: (filters: object, displayCurrency?: string) =>
    [...accountKeys.transactions(), "overview", "linked-ad-sales-v1", filters, displayCurrency] as const,
  transfers: () => ["transfers"] as const,
  transferPage: (filters: object, displayCurrency?: string) =>
    [...accountKeys.transfers(), "overview", filters, displayCurrency] as const,
};

export const memberFinanceKeys = {
  all: () => ["member-finance"] as const,
  summaries: (displayCurrency?: string) => ["member-finance", "summaries", ...(displayCurrency ? [displayCurrency] : [])] as const,
  detail: (memberId: string, displayCurrency?: string) => ["member-finance", "detail", memberId, ...(displayCurrency ? [displayCurrency] : [])] as const,
  investmentTransactions: (memberId: string, displayCurrency?: string) =>
    ["member-finance", "investment-transactions", memberId, ...(displayCurrency ? [displayCurrency] : [])] as const,
};

export const dashboardKeys = {
  /** Prefix of every comparison query (all periods and currencies). */
  comparisonRoot: () => ["dashboard-summary", "comparison"] as const,
  comparison: (dateFrom: string, dateTo: string, displayCurrency?: string) =>
    ["dashboard-summary", "comparison", dateFrom, dateTo, "v2", ...(displayCurrency ? [displayCurrency] : [])] as const,
  theoryEvidence: (dateFrom: string, dateTo: string, workspaceId = "", timezone = "") =>
    ["dashboard-summary", "theory-evidence", dateFrom, dateTo, "v2", workspaceId, timezone] as const,
  theories: () => ["dashboard-theories"] as const,
  intakeTest: () => ["dashboard-theories", "intake-test", "v1"] as const,
  summary: (
    rangeMode?: string,
    dateFrom?: string | null,
    dateTo?: string | null,
    displayCurrency?: string,
  ) =>
    rangeMode
      ? ([
          "dashboard-summary",
          rangeMode,
          dateFrom ?? null,
          dateTo ?? null,
          // The persisted report now uses channel subscriber totals and VP arrivals.
          "v6",
          ...(displayCurrency ? [displayCurrency] : []),
        ] as const)
      : (["dashboard-summary"] as const),
};

export const adHypothesisKeys = {
  all: ["ad-hypotheses"] as const,
  list: (filters: object, displayCurrency?: string) =>
    [...adHypothesisKeys.all, "list", filters, displayCurrency] as const,
  detail: (hypothesisId: string | undefined, displayCurrency?: string) =>
    [...adHypothesisKeys.all, "detail", hypothesisId, displayCurrency] as const,
};

export const adCampaignKeys = {
  root: ["ad-campaigns"] as const,
  list: () => ["ad-campaigns"] as const,
  detail: (campaignId: string, displayCurrency?: string) =>
    ["ad-campaigns", "detail", campaignId, displayCurrency] as const,
  page: (params: Readonly<Record<string, unknown>>) =>
    ["ad-campaigns", "list", params] as const,
  admissionViewAnalytics: (campaignId?: string) =>
    ["ad-campaign-admission-view-analytics", campaignId] as const,
  retention: (campaignId?: string) => ["ad-campaign-retention", campaignId] as const,
  inviteLinkWindows: (campaignId?: string) => ["ad-campaign-invite-windows", campaignId] as const,
  inviteLinkHistory: (campaignId?: string) =>
    ["campaign-invite-link-history", campaignId] as const,
};

export const mutualPromotionFolderKeys = {
  all: ["mutual-promotion-folders"] as const,
  inviteOptionsRoot: () =>
    ["mutual-promotion-folders", "invite-options"] as const,
  list: (params?: { page?: number; pageSize?: number; status?: string; displayCurrency?: string }) =>
    ["mutual-promotion-folders", "list", params ?? {}] as const,
  detail: (folderId: string, displayCurrency?: string) =>
    ["mutual-promotion-folders", "detail", folderId, ...(displayCurrency ? [displayCurrency] : [])] as const,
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
  list: (displayCurrency?: string) => ["telegram-channel-networks", ...(displayCurrency ? ["display", displayCurrency] : [])] as const,
  options: () => ["telegram-channel-networks", "options"] as const,
  detail: (networkId: string, displayCurrency?: string) =>
    ["telegram-channel-network", networkId, ...(displayCurrency ? [displayCurrency] : [])] as const,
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
