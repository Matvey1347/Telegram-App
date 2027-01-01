import type { AdFunnelExplanation } from "@telegram-system/shared";
import type {
  AdPlacementCheckPayload,
  AdPlacementCheckResult,
  AdPlacementObservations,
} from "@telegram-system/shared";
import type { CampaignInviteRule, CampaignInviteWindow } from "@telegram-system/shared";
import type { AxiosInstance, AxiosRequestConfig } from "axios";
import type { PaginatedResponse } from "@telegram-system/shared";
import type {
  AdCampaign,
  AdCampaignAdmissionAnalyticsHistory,
  AdCampaignAnalyticsInput,
  AdCampaignAnalyticsSummary,
  AdCampaignInviteLinkHistory,
  AdCampaignRetention,
  AdCampaignInviteLinkRefreshProgress,
  AdCampaignInviteLinkRefreshResult,
  AdCampaignPerformanceSummary,
  AdHypothesis,
  AdHypothesisDetail,
  AdHypothesisInviteLinkHistory,
  AdHypothesisSummary,
  CreateAdHypothesisPayload,
  DailyAnalyticsSyncRun,
  PaginationParams,
  Promo,
  UpdateAdHypothesisPayload,
  ResolvedEmoji,
} from "../../api-types";

export type PromoLeadType = { name: string; iconId: string | null; iconPresentation: ResolvedEmoji | null; color?: string | null };

type PaginatedGetter = <T>(
  path: string,
  params?: Record<string, unknown>,
) => Promise<PaginatedResponse<T>>;
type CrudFactory = <T>(path: string) => {
  list: () => Promise<T[]>;
  get: (id: string) => Promise<T>;
  create: (payload: Record<string, unknown>) => Promise<T>;
  update: (id: string, payload: Record<string, unknown>) => Promise<T>;
  remove: (id: string) => Promise<T>;
};
type StreamProgressAction = <TResult, TItem>(
  path: string,
  payload: unknown,
  onProgress: (item: TItem, current: number, total: number) => void,
) => Promise<TResult>;

export function createMarketingApi({
  api,
  quietCrud,
  getPaginated,
  quietMutationConfig,
  streamProgressAction,
}: {
  api: AxiosInstance;
  quietCrud: CrudFactory;
  getPaginated: PaginatedGetter;
  quietMutationConfig: AxiosRequestConfig;
  streamProgressAction: StreamProgressAction;
}) {
  const promoCrud = quietCrud<Promo>("/promos");
  const promosApi = {
    leadTypeCatalog: async () =>
      (await api.get<PromoLeadType[]>("/promos/lead-type-catalog")).data,
    leadTypeCapabilities: async () => {
      try {
        const { data } = await api.get<{ color?: boolean; rename?: boolean }>("/promos/lead-type-capabilities", quietMutationConfig);
        return { color: data.color === true, rename: data.rename === true };
      } catch {
        return { color: false, rename: false };
      }
    },
    createLeadType: async (payload: { name: string; iconId: string | null; color?: string | null }) =>
      (await api.post("/promos/lead-types", payload)).data,
    updateLeadType: async (payload: { name: string; newName?: string; iconId?: string | null; color?: string | null }) =>
      (await api.patch("/promos/lead-types", payload)).data,
    leadTypes: async () =>
      (await api.get<string[]>("/promos/lead-types")).data,
    get: promoCrud.get,
    create: promoCrud.create,
    update: promoCrud.update,
    setArchived: async (id: string, archived: boolean) =>
      (await api.patch<Promo>(`/promos/${id}/archive`, { archived })).data,
    remove: promoCrud.remove,
    listPage: async (
      params?: PaginationParams & {
        telegramChannelId?: string;
        telegramChannelIds?: string;
        search?: string;
        archived?: boolean;
        isClient?: boolean;
        isLeads?: boolean;
        forAdvertiserId?: string;
        advertiserId?: string;
        leadType?: string;
      },
    ) => getPaginated<Promo>("/promos", params),
    uploadImage: async (file: File) => {
      const formData = new FormData();
      formData.append("file", file);
      return (
        await api.post<{ imageUrl: string }>("/promos/upload-image", formData, {
          headers: { "Content-Type": "multipart/form-data" },
        })
      ).data;
    },
  };
  const campaignCrud = quietCrud<AdCampaign>("/ad-campaigns");
  const adCampaignsApi = {
    get: async (id: string, displayCurrency?: string) =>
      (await api.get<AdCampaign>(`/ad-campaigns/${id}`, { params: { displayCurrency } })).data,
    create: campaignCrud.create,
    update: campaignCrud.update,
    remove: campaignCrud.remove,
    placements: async (id: string, params: PaginationParams) =>
      (await api.get<AdPlacementObservations>(`/ad-campaigns/${id}/placement-observations`, { params, headers: { "X-Bypass-Response-Cache": "true" } })).data,
    checkPlacements: async (id: string, payload: AdPlacementCheckPayload) =>
      (await api.post<AdPlacementCheckResult>(`/ad-campaigns/${id}/placement-observations/check`, payload, quietMutationConfig)).data,
    planPlacements: async (id: string, params: PaginationParams) =>
      (await api.get<AdPlacementObservations>(`/cross-promotion-plans/${id}/placement-observations`, { params, headers: { "X-Bypass-Response-Cache": "true" } })).data,
    checkPlanPlacements: async (id: string, payload: AdPlacementCheckPayload) =>
      (await api.post<AdPlacementCheckResult>(`/cross-promotion-plans/${id}/placement-observations/check`, payload, quietMutationConfig)).data,
    inviteLinkWindows: async (id: string) => (await api.get<CampaignInviteWindow[]>(`/ad-campaigns/${id}/invite-link-windows`, { headers: { "X-Bypass-Response-Cache": "true" } })).data,
    setInviteLinkWindows: async (id: string, windows: Array<CampaignInviteRule & { inviteLinkId: string }>) =>
      (await api.put<{ windows: CampaignInviteWindow[]; failed: string[] }>(`/ad-campaigns/${id}/invite-link-windows`, { windows }, quietMutationConfig)).data,
    listPage: async (
      params?: PaginationParams & {
        displayCurrency?: string;
        telegramChannelId?: string;
        telegramChannelIds?: string;
        search?: string;
        dateFrom?: string;
        dateTo?: string;
        sort?:
          | "date_desc"
          | "date_asc"
          | "cost_desc"
          | "cost_asc"
          | "joined_desc"
          | "joined_asc";
      },
    ) =>
      (
        await api.get<PaginatedResponse<AdCampaign>>("/ad-campaigns", {
          params,
          // Request metrics are derived from live invite-link counters. Do
          // not keep a stale campaign summary in the response cache.
          headers: { "X-Bypass-Response-Cache": "true" },
        })
      ).data,
    updateAnalyticsInput: async (
      id: string,
      payload: AdCampaignAnalyticsInput,
    ) =>
      (
        await api.patch<AdCampaign>(
          `/ad-campaigns/${id}/analytics-input`,
          payload,
        )
      ).data,
    recalculateAnalytics: async (id: string) =>
      (await api.post<AdCampaign>(`/ad-campaigns/${id}/recalculate-analytics`))
        .data,
    refreshInviteLinkData: (
      id: string,
      onProgress: (
        item: AdCampaignInviteLinkRefreshProgress,
        current: number,
        total: number,
      ) => void,
    ) =>
      streamProgressAction<
        AdCampaignInviteLinkRefreshResult,
        AdCampaignInviteLinkRefreshProgress
      >(`/ad-campaigns/${id}/refresh-invite-links`, {}, onProgress),
    analyticsSummary: async (id: string) =>
      (
        await api.get<AdCampaignAnalyticsSummary>(
          `/ad-campaigns/${id}/analytics-summary`,
        )
      ).data,
    performanceSummary: async (params?: {
      channelId?: string;
      telegramChannelIds?: string;
      hypothesisId?: string;
      dateFrom?: string;
      dateTo?: string;
    }) =>
      (
        await api.get<AdCampaignPerformanceSummary>(
          "/ad-campaigns/performance-summary",
          { params },
        )
      ).data,
    explainFunnel: async (id: string) =>
      (await api.post<AdFunnelExplanation>(`/ad-campaigns/${id}/funnel-explanation`, {}, quietMutationConfig)).data,
    retention: async (id: string) =>
      (await api.get<AdCampaignRetention>(`/ad-campaigns/${id}/retention`))
        .data,
    inviteLinkHistory: async (id: string, limit = 120) =>
      (
        await api.get<AdCampaignInviteLinkHistory>(
          `/ad-campaigns/${id}/invite-link-history`,
          { params: { limit } },
        )
      ).data,
    admissionViewAnalytics: async (id: string) =>
      (
        await api.get<AdCampaignAdmissionAnalyticsHistory>(
          `/ad-campaigns/${id}/admission-view-analytics`,
        )
      ).data,
  };
  const telegramSyncApi = {
    runDailyAnalytics: async () =>
      (
        await api.post<DailyAnalyticsSyncRun>(
          "/telegram-sync/daily-analytics/run",
        )
      ).data,
    lastDailyAnalyticsRun: async () =>
      (
        await api.get<DailyAnalyticsSyncRun | null>(
          "/telegram-sync/daily-analytics/last-run",
        )
      ).data,
    dailyAnalyticsRuns: async (limit = 20) =>
      (
        await api.get<DailyAnalyticsSyncRun[]>(
          "/telegram-sync/daily-analytics/runs",
          { params: { limit } },
        )
      ).data,
  };
  const adHypothesesApi = {
    listPage: async (
      params?: PaginationParams & {
        search?: string;
        telegramChannelIds?: string;
        displayCurrency?: string;
      },
    ) => getPaginated<AdHypothesis>("/ad-hypotheses", params),
    get: async (id: string, displayCurrency?: string) =>
      (await api.get<AdHypothesisDetail>(`/ad-hypotheses/${id}`, { params: { displayCurrency } })).data,
    updateCampaignAnalyticsInput: async (
      id: string,
      excludeFromAnalytics: boolean,
    ) =>
      (
        await api.patch<{
          hypothesisId: string;
          campaignIds: string[];
          updatedCount: number;
          excludeFromAnalytics: boolean;
        }>(`/ad-hypotheses/${id}/campaigns/analytics-input`, {
          excludeFromAnalytics,
        })
      ).data,
    inviteLinkHistory: async (id: string) =>
      (
        await api.get<AdHypothesisInviteLinkHistory>(
          `/ad-hypotheses/${id}/invite-link-history`,
        )
      ).data,
    create: async (payload: CreateAdHypothesisPayload) =>
      (
        await api.post<AdHypothesisDetail>(
          "/ad-hypotheses",
          payload,
          quietMutationConfig,
        )
      ).data,
    update: async (id: string, payload: UpdateAdHypothesisPayload) =>
      (
        await api.patch<AdHypothesisDetail>(
          `/ad-hypotheses/${id}`,
          payload,
          quietMutationConfig,
        )
      ).data,
    remove: async (id: string) =>
      (
        await api.delete<{ success: boolean }>(
          `/ad-hypotheses/${id}`,
          quietMutationConfig,
        )
      ).data,
    summary: async (id: string) =>
      (await api.get<AdHypothesisSummary>(`/ad-hypotheses/${id}/summary`)).data,
  };

  return {
    promosApi,
    adCampaignsApi,
    telegramSyncApi,
    adHypothesesApi,
  };
}
