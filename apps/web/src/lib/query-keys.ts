export {
  networkKeys,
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

export {
  adHypothesisKeys,
  adCampaignKeys,
  mutualPromotionFolderKeys,
  botBillingKeys,
  botAdsKeys,
} from "./query-keys/growth";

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
  /** Under the summary root, so a payment or a deal refreshes it as well. */
  todos: (workspaceId: string) => ["dashboard-summary", "todos", workspaceId] as const,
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

export const publicationNotificationKeys = {
  settings: (workspaceId: string) => ["publication-notifications", workspaceId, "settings"] as const,
  preview: (workspaceId: string, channelId: string) => ["publication-notifications", workspaceId, "preview", channelId] as const,
};
