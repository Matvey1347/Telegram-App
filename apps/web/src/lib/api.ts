import { api, silentFeedbackConfig, withFeedback } from "./http/api-client";
import { streamProgressAction } from "./http/api-progress";
import {
  crud,
  getAllPaginatedItems,
  getPaginated,
  hasExplicitPagination,
  quietCrud,
  quietMutationConfig,
} from "./http/api-helpers";
export {
  syncTelegramChannelNow,
  syncTelegramChannelNowWithProgress,
  syncTelegramChannelHistorical,
  syncTelegramChannelDeep,
  syncTelegramChannelPostMetrics,
  getTelegramChannelAnalytics,
  getTelegramChannelPosts,
  getAllTelegramChannelPosts,
  getTelegramChannelInviteLinks,
  getTelegramChannelInviteLinksForSelect,
  getTelegramChannelInitialInviteLink,
  getAllTelegramChannelInviteLinks,
  getTelegramChannelInviteLinkHistory,
  getTelegramChannelPromos,
  telegramChannelNetworksApi,
  telegramUserAccountsApi,
  telegramBotsApi,
  telegramChannelsApi,
  telegramContentHypothesesApi,
  telegramPublicationSchedulesApi,
  telegramSystemBotApi,
} from "./features/telegram/api-instance";
export {
  API_MUTATION_EVENT,
  api,
  apiErrorMessage,
  getLastCorrelationId,
  isApiNetworkError,
  withFreshApiReads,
  withQuietApiFeedback,
} from "./http/api-client";
export type {
  ApiFeedbackConfig,
  ApiFeedbackMode,
  ApiMutationEventDetail,
  StructuredApiErrorPayload,
} from "./http/api-client";
export { streamProgressAction } from "./http/api-progress";
export type {
  BulkProgressHandler,
  StreamProgressHandler,
  StreamRequestOptions,
} from "./http/api-progress";

export type { SyncOperationResult } from "@telegram-system/shared";
import { createApplicationLogsApi } from "./features/operations/application-logs-api";
import { createDashboardApi } from "./features/dashboard/dashboard-api";
import { createTrashApi } from "./features/operations/trash-api";
import { createWorkspaceJobsApi } from "./features/operations/workspace-jobs-api";
import { createFinanceApi } from "./features/finance/finance-api";
import { createMarketingApi } from "./features/growth/marketing-api";
import { createTelegramAdSalesApi } from "./features/growth/telegram-ad-sales-api";
import { createScheduledTasksApi } from "./features/operations/scheduled-tasks-api";
import { createWorkspaceApi } from "./features/workspace/workspace-api";
export type { TelegramAdCrmAdvertiserListItem } from "@telegram-system/shared";
export type {
  ScheduledTaskListResponse,
  ScheduledTaskRunSummary,
  ScheduledTaskSchedule,
  ScheduledTaskView,
  UpdateScheduledTaskPayload,
} from "@telegram-system/shared";
import type { PaginatedResponse } from "./api-types";
export type {
  TelegramChannelAccessMode,
  StructuredApiError,
  BulkActionResultItem,
  BulkActionResult,
  AccountMe,
  Account,
  AccountTransactionStats,
  AdCampaign,
  AdCampaignAdmissionAnalyticsHistory,
  AdCampaignAdmissionLatestBatch,
  AdCampaignAdmissionViewAnalytics,
  AdCampaignAdmissionViewPoint,
  AdCampaignAnalyticsFields,
  AdCampaignAnalyticsInput,
  AdCampaignAnalyticsSummary,
  AdCampaignHypothesisLink,
  AdCampaignInviteLinkHistory,
  AdCampaignInviteLinkRefreshProgress,
  AdCampaignInviteLinkRefreshResult,
  AdCampaignKpiStatus,
  AdCampaignPerformanceSummary,
  AdHypothesis,
  AdHypothesisCampaign,
  AdHypothesisCampaignSummary,
  AdHypothesisDetail,
  AdHypothesisInviteLinkHistory,
  AdHypothesisKpiStatus,
  AdHypothesisStatus,
  AdHypothesisSummary,
  AdmissionAnalyticsBaselineMethod,
  AdmissionAnalyticsDataQuality,
  AdmissionAnalyticsDetectionMode,
  AdvertisingChannel,
  ApiErrorPayload,
  AssignedMember,
  AuthResponse,
  CreateAdHypothesisPayload,
  CreateTelegramChannelNetworkPayload,
  Currency,
  CurrencyDisplayMode,
  DailyAnalyticsSyncRun,
  DashboardSummary,
  EntityAssignment,
  GlobalSearchResult,
  Icon,
  IconType,
  ImportedTelegramSource,
  InviteLinkHistoryPoint,
  InviteLinkHistorySummary,
  MeResponse,
  PaginatedResponse,
  PaginationMeta,
  PaginationParams,
  PostGroup,
  PostGroupStatusSummary,
  Promo,
  ResolvedEmoji,
  TelegramAccountChannelImportItem,
  TelegramAnalyticsSources,
  TelegramBot,
  TelegramChannel,
  TelegramChannelAdAnalysis,
  TelegramChannelAdAnalysisPayload,
  TelegramChannelAdAnalysisStatus,
  TelegramChannelAdminLink,
  TelegramChannelAnalyticsResponse,
  TelegramChannelAnalyticsSummary,
  TelegramChannelAudience,
  TelegramChannelAudienceSnapshot,
  TelegramChannelDataType,
  TelegramChannelFinancialSummary,
  TelegramChannelImportPayload,
  TelegramChannelNetwork,
  TelegramChannelNetworkOption,
  TelegramChannelNetworkChannelSummary,
  TelegramChannelNetworkDetail,
  TelegramChannelNetworkKpiStatus,
  TelegramChannelNetworkMember,
  TelegramChannelNetworkSummary,
  TelegramChannelSelectOption,
  TelegramChannelSourceAccess,
  TelegramChannelSourceRole,
  TelegramChannelSyncNowPayload,
  TelegramChannelSyncSelection,
  TelegramChannelTimePost,
  TelegramInviteLink,
  TelegramInviteLinkOption,
  TelegramInviteLinkHistory,
  TelegramManagedPost,
  TelegramManagedPostGroupSummary,
  TelegramManagedPostLinkTarget,
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostsImportRow,
  TelegramManagedPostsImportPayload,
  TelegramManagedPostsImportProgressItem,
  TelegramManagedPostsImportResult,
  TelegramManagedPostsImportResultRow,
  TelegramManagedPostRevision,
  TelegramManagedPostStatus,
  TelegramPost,
  TelegramPostAnalyticsItem,
  TelegramSourceChannelAccess,
  TelegramSourcePermissions,
  TelegramSourceType,
  TelegramSyncResult,
  TelegramSyncedDialogChannel,
  TelegramUserAccount,
  TelegramUserAccountSyncDialogsResponse,
  Transaction,
  TransactionCategory,
  TransactionType,
  Transfer,
  UpdateAdHypothesisPayload,
  UpdateTelegramChannelNetworkPayload,
  User,
  MemberSummary,
  WorkspaceInfo,
  WorkspaceMember,
  WorkspaceMemberSelectOption,
  WorkspaceRole,
} from "./api-types";

export const applicationLogsApi = createApplicationLogsApi(
  api,
  silentFeedbackConfig,
);

const workspaceApi = createWorkspaceApi({
  api,
  crud,
  silentFeedbackConfig,
  withFeedback,
});

export const {
  accountApi,
  authApi,
  globalSearchApi,
  iconsApi,
  workspaceMembersApi,
  memberFinanceApi,
  workspacesApi,
} = workspaceApi;

const financeApi = createFinanceApi({
  api,
  getPaginated,
  getAllPaginatedItems,
  hasExplicitPagination,
  quietCrud,
  quietMutationConfig,
});

export const {
  accountsApi,
  investmentsApi,
  transactionsApi,
  transactionCategoriesApi,
  transfersApi,
  currenciesApi,
} = financeApi;

export type {
  CurrencySettings,
  ExchangeRate,
  TransactionQuery,
  TransferQuery,
} from "./features/finance/finance-api";

const marketingApi = createMarketingApi({
  api,
  quietCrud,
  getPaginated,
  quietMutationConfig,
  streamProgressAction,
});

export const {
  promosApi,
  adCampaignsApi,
  telegramSyncApi,
  adHypothesesApi,
} = marketingApi;

export const telegramAdSalesApi = createTelegramAdSalesApi({
  api,
  getPaginated,
  silentFeedbackConfig,
  streamProgressAction,
});

export const scheduledTasksApi = createScheduledTasksApi(api);

export type { TrashItem } from "./features/operations/trash-api";
export const trashApi = createTrashApi(api);

export const workspaceJobsApi = createWorkspaceJobsApi(
  api,
  silentFeedbackConfig,
);

const dashboardApi = createDashboardApi(api);
export const getDashboardSummary = dashboardApi.getSummary;
export const getDashboardComparison = dashboardApi.getComparison;
export const getDashboardTheoryEvidence = dashboardApi.getTheoryEvidence;
export const getDashboardIntakeTest = dashboardApi.getIntakeTest;
export const getDashboardTheories = dashboardApi.getTheories;
export const setDashboardTheoryStart = dashboardApi.setTheoryStart;
export const completeDashboardTheory = dashboardApi.completeTheory;
export const setDashboardRequestPrice = dashboardApi.setRequestPrice;
