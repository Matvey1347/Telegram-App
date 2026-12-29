import type { PublicationConfirmationDelivery } from "@telegram-system/shared";
import axios, { type AxiosInstance, type AxiosRequestConfig } from "axios";
import type {
  AdCampaignTracking,
  TelegramAdAvailabilityResponse,
  TelegramAdPriceQuote,
  TelegramAdPriceSnapshot,
  TelegramAdPricingSeriesResponse,
  TelegramAdProduct,
  TelegramAdSale,
  TelegramAdSalePublicationDeletionProgress,
  TelegramAdSalePublicationDeletionResult,
  TelegramAdAnalyticsAlertsResponse,
  TelegramAdAnalyticsOverviewResponse,
  TelegramAdAnalyticsSummaryResponse,
  TelegramAdChannelBaseline,
  TelegramAdChannelSetup,
  TelegramAdChannelPricingSettings,
  TelegramAdChannelAnalyticsResponse,
  TelegramAdInventoryAnalyticsResponse,
  TelegramAdNetworkAnalyticsResponse,
  TelegramAdRevenueSeriesResponse,
  TelegramAdSaleMetricsResponse,
  TelegramAdSalePayment,
  TelegramAdSchedulePolicy,
  TelegramAdSalesMemberPreferences,
  TelegramAdSalesWorkspaceSettings,
  TelegramAdSalesBulkCreateRequest,
  TelegramAdSalesBulkCreateResponse,
  TelegramAdSaleCheckoutAdmission,
  TelegramAdSaleCheckoutAttempt,
  TelegramAdSaleCheckoutRequest,
  TelegramAdSaleCheckoutResponse,
  TelegramAdSaleEditWorkflowRequest,
  TelegramAdSaleEditWorkflowProgress,
  TelegramAdSaleDraft,
  TelegramAdQuotePreviewBatchRequest,
  TelegramAdQuotePreviewBatchResponse,
  TelegramAdSalesListResult,
} from "@telegram-system/shared";
import type { PaginatedResponse, PaginationParams } from "../../api-types";
import type { TelegramManagedPost } from "../../api-types/telegram/telegram-posts";
import { AD_SALE_CHECKOUT_KEY_USED, AD_SALE_SAVED_WITHOUT_THIS_POST } from "@telegram-system/shared";

import { createTelegramAdCrmApi } from "./telegram-ad-crm-api";
import { apiErrorMessage } from "../../http/api-client";
import { ApiStreamError } from "../../http/api-progress";
import { clearAdSaleCheckoutUncertainty, markAdSaleCheckoutUncertain } from "./ad-sale-checkout-attempt";

export type DealPricing = { expectedAmount: number } & (
  | { dealKind: "PLACEMENT" }
  | { dealKind: "LEADS"; unitPrice: number; count: number; paymentLater?: false }
  | { dealKind: "LEADS"; unitPrice?: number; count?: number; paymentLater: true }
);

type TelegramAdSalesApiDeps = {
  api: AxiosInstance;
  getPaginated: <T>(
    path: string,
    params?: Record<string, unknown>,
  ) => Promise<PaginatedResponse<T>>;
  silentFeedbackConfig: AxiosRequestConfig;
  streamProgressAction: <TResult, TItem>(
    path: string,
    payload: unknown,
    onProgress: (item: TItem, current: number, total: number) => void,
    options?: { signal?: AbortSignal; headers?: Record<string, string> },
  ) => Promise<TResult>;
};

/** A refusal of the server with its code, or that no answer came and the sale may be there. */
function checkoutRefusal(error: unknown) {
  if (!axios.isAxiosError(error)) return error;
  if (!error.response) return new Error("Request timed out. The sale may have been created. Check the sales list.");
  const { code, correlationId } = (error.response.data ?? {}) as { code?: string; correlationId?: string };
  return new ApiStreamError(apiErrorMessage(error), {
    status: error.response.status,
    // The key has a deal, and what the job layer compared says that the answers differ.
    code: code === "WORKSPACE_JOB_IDEMPOTENCY_CONFLICT" ? AD_SALE_CHECKOUT_KEY_USED : code,
    correlationId,
  });
}

export function createTelegramAdSalesApi({
  api,
  getPaginated,
  silentFeedbackConfig,
  streamProgressAction,
}: TelegramAdSalesApiDeps) {
  return {
    ...createTelegramAdCrmApi(api, getPaginated, silentFeedbackConfig),
    getWorkspaceSettings: async () =>
      (
        await api.get<TelegramAdSalesWorkspaceSettings>(
          "/telegram-ad-sales/settings/workspace",
        )
      ).data,
    updateWorkspaceSettings: async (payload: Record<string, unknown>) =>
      (
        await api.put<TelegramAdSalesWorkspaceSettings>(
          "/telegram-ad-sales/settings/workspace",
          payload,
        )
      ).data,
    getPreferences: async () =>
      (
        await api.get<TelegramAdSalesMemberPreferences>(
          "/telegram-ad-sales/preferences",
        )
      ).data,
    updatePreferences: async (payload: Record<string, unknown>, workspaceId?: string) =>
      (
        await api.put<TelegramAdSalesMemberPreferences>(
          "/telegram-ad-sales/preferences",
          payload,
          workspaceId ? { ...silentFeedbackConfig, headers: { "X-Workspace-Id": workspaceId } } : silentFeedbackConfig,
        )
      ).data,
    listSalesPage: async (
      params?: PaginationParams & {
        status?: string;
        advertiserId?: string;
        search?: string;
        displayCurrency?: string;
        unpaidLeads?: "true";
        /** Every live leads deal, paid or not (a paid one can take a further batch of leads). */
        payableLeads?: "true";
      },
      signal?: AbortSignal,
    ) =>
      (
        await api.get<TelegramAdSalesListResult>("/telegram-ad-sales", {
          params,
          signal,
        })
      ).data,
    getSale: async (id: string, displayCurrency?: string) =>
      (await api.get<TelegramAdSale>(`/telegram-ad-sales/${id}`, { params: { displayCurrency } })).data,
    getCampaignTracking: async (saleId: string, signal?: AbortSignal) =>
      (await api.get<AdCampaignTracking>(
        `/telegram-ad-sales/sales/${encodeURIComponent(saleId)}/campaign-tracking`,
        { signal },
      )).data,
    listDrafts: async () =>
      (await api.get<TelegramAdSaleDraft[]>("/telegram-ad-sales/drafts")).data,
    createDraft: async (payload: {
      title?: string | null;
      payload: Record<string, unknown>;
    }) =>
      (
        await api.post<TelegramAdSaleDraft>(
          "/telegram-ad-sales/drafts",
          payload,
        )
      ).data,
    updateDraft: async (
      id: string,
      payload: { title?: string | null; payload: Record<string, unknown> },
    ) =>
      (
        await api.patch<TelegramAdSaleDraft>(
          `/telegram-ad-sales/drafts/${id}`,
          payload,
        )
      ).data,
    deleteDraft: async (id: string, workspaceId?: string) => {
      await api.delete(`/telegram-ad-sales/drafts/${id}`, workspaceId ? { headers: { "X-Workspace-Id": workspaceId } } : undefined);
    },
    sendToBot: async (id: string) =>
      (await api.post<PublicationConfirmationDelivery>(
        `/telegram-ad-sales/${id}/send-to-bot`, undefined, silentFeedbackConfig,
      )).data,
    createSale: async (payload: Record<string, unknown>, silent = false) =>
      (
        await api.post<TelegramAdSale>(
          "/telegram-ad-sales",
          payload,
          silent ? silentFeedbackConfig : undefined,
        )
      ).data,
    checkoutSale: async (
      payload: TelegramAdSaleCheckoutRequest,
      silent = false,
    ) =>
      (
        await api.post<TelegramAdSaleCheckoutResponse>(
          "/telegram-ad-sales/checkout",
          payload,
          silent ? silentFeedbackConfig : undefined,
        )
      ).data,
    /** Saves the deal under the key of the attempt; its posts are made by the job of the answer. */
    checkoutSaleJob: async (payload: TelegramAdSaleCheckoutRequest, workspaceId?: string) => {
      const attempt = markAdSaleCheckoutUncertain(workspaceId);
      try {
        return (
          await api.post<TelegramAdSaleCheckoutAdmission>("/telegram-ad-sales/checkout-jobs", payload, {
            ...silentFeedbackConfig,
            timeout: 60_000,
            headers: {
              "Idempotency-Key": attempt.key,
              ...(attempt.workspaceId !== "default" ? { "X-Workspace-Id": attempt.workspaceId } : {}),
            },
          })
        ).data;
      } catch (error) {
        const refusal = checkoutRefusal(error);
        if (refusal instanceof ApiStreamError && refusal.status < 500 && refusal.code !== AD_SALE_CHECKOUT_KEY_USED && refusal.code !== AD_SALE_SAVED_WITHOUT_THIS_POST) {
          clearAdSaleCheckoutUncertainty(attempt);
        }
        throw refusal;
      }
    },
    /** What became of a checkout whose answer did not come, by the key it was sent with. */
    findCheckoutAttempt: async (key: string, workspaceId: string) =>
      (
        await api.get<TelegramAdSaleCheckoutAttempt>(
          `/telegram-ad-sales/checkout-attempts/${encodeURIComponent(key)}`,
          workspaceId === "default" ? silentFeedbackConfig : { ...silentFeedbackConfig, headers: { "X-Workspace-Id": workspaceId } },
        )
      ).data,
    saveSaleWorkflow: async (
      saleId: string,
      payload: TelegramAdSaleEditWorkflowRequest,
      onProgress: (
        item: TelegramAdSaleEditWorkflowProgress,
        current: number,
        total: number,
      ) => void,
    ) =>
      streamProgressAction<TelegramAdSale, TelegramAdSaleEditWorkflowProgress>(
        `/telegram-ad-sales/${saleId}/edit-workflow`,
        payload,
        onProgress,
      ),
    bulkCreate: async (
      payload: TelegramAdSalesBulkCreateRequest,
      silent = false,
    ) =>
      (
        await api.post<TelegramAdSalesBulkCreateResponse>(
          "/telegram-ad-sales/bulk",
          payload,
          silent ? silentFeedbackConfig : undefined,
        )
      ).data,
    updateSale: async (
      id: string,
      payload: Record<string, unknown>,
      silent = false,
    ) =>
      (
        await api.patch<TelegramAdSale>(
          `/telegram-ad-sales/${id}`,
          payload,
          silent ? silentFeedbackConfig : undefined,
        )
      ).data,
    deleteSale: async (id: string) =>
      (
        await api.delete<{ id: string; channelIds: string[] }>(
          `/telegram-ad-sales/${id}`,
        )
      ).data,
    listProductsPage: async (
      params?: PaginationParams & {
        telegramChannelId?: string;
        isActive?: boolean;
      },
    ) => getPaginated<TelegramAdProduct>("/telegram-ad-sales/products", params),
    listChannelProducts: async (channelId: string) =>
      (
        await api.get<TelegramAdProduct[]>(
          `/telegram-ad-sales/channels/${channelId}/products`,
        )
      ).data,
    listProductsByChannels: async (channelIds: string[]) =>
      (
        await api.get<Record<string, TelegramAdProduct[]>>(
          "/telegram-ad-sales/products/by-channels",
          { params: { channelIds: [...new Set(channelIds)].join(",") } },
        )
      ).data,
    getChannelSetup: async (channelId: string) =>
      (
        await api.get<TelegramAdChannelSetup>(
          `/telegram-ad-sales/channels/${channelId}/setup`,
        )
      ).data,
    createProduct: async (
      channelId: string,
      payload: Record<string, unknown>,
    ) =>
      (
        await api.post<TelegramAdProduct>(
          `/telegram-ad-sales/channels/${channelId}/products`,
          payload,
        )
      ).data,
    updateProduct: async (id: string, payload: Record<string, unknown>) =>
      (
        await api.patch<TelegramAdProduct>(
          `/telegram-ad-sales/products/${id}`,
          payload,
        )
      ).data,
    deactivateProduct: async (id: string) =>
      (await api.delete(`/telegram-ad-sales/products/${id}`)).data,
    getPolicy: async (channelId: string) =>
      (
        await api.get<TelegramAdSchedulePolicy>(
          `/telegram-ad-sales/channels/${channelId}/policy`,
        )
      ).data,
    getChannelBaseline: async (channelId: string) =>
      (
        await api.get<TelegramAdChannelBaseline>(
          `/telegram-ad-sales/channels/${channelId}/baseline`,
        )
      ).data,
    updateChannelPricing: async (
      channelId: string,
      payload: Record<string, unknown>,
    ) =>
      (
        await api.put<TelegramAdChannelPricingSettings>(
          `/telegram-ad-sales/channels/${channelId}/pricing`,
          payload,
        )
      ).data,
    updatePolicy: async (channelId: string, payload: Record<string, unknown>) =>
      (
        await api.put<TelegramAdSchedulePolicy>(
          `/telegram-ad-sales/channels/${channelId}/policy`,
          payload,
        )
      ).data,
    recommendPolicy: async (
      channelId: string,
      payload?: Record<string, unknown>,
    ) =>
      (
        await api.post(
          `/telegram-ad-sales/channels/${channelId}/policy/recommend`,
          payload ?? {},
        )
      ).data,
    createQuote: async (payload: Record<string, unknown>, silent = false) =>
      (
        await api.post<TelegramAdPriceQuote>(
          "/telegram-ad-sales/quotes",
          payload,
          silent ? silentFeedbackConfig : undefined,
        )
      ).data,
    previewQuotes: async (
      payload: TelegramAdQuotePreviewBatchRequest,
      signal?: AbortSignal,
      workspaceId?: string,
    ) =>
      (
        await api.post<TelegramAdQuotePreviewBatchResponse>(
          "/telegram-ad-sales/quotes/preview",
          payload,
          { ...silentFeedbackConfig, signal, ...(workspaceId ? { headers: { "X-Workspace-Id": workspaceId } } : {}) },
        )
      ).data,
    priceHistory: async (
      channelId: string,
      params?: { telegramAdProductId?: string; limit?: number },
    ) =>
      (
        await api.get<TelegramAdPriceSnapshot[]>(
          `/telegram-ad-sales/channels/${channelId}/price-history`,
          { params },
        )
      ).data,
    availability: async (payload: Record<string, unknown>) =>
      (
        await api.post<TelegramAdAvailabilityResponse>(
          "/telegram-ad-sales/availability",
          payload,
          silentFeedbackConfig,
        )
      ).data,
    analyticsSummary: async (params?: Record<string, unknown>) =>
      (
        await api.get<TelegramAdAnalyticsSummaryResponse>(
          "/telegram-ad-sales/analytics/summary",
          { params },
        )
      ).data,
    analyticsOverview: async (params?: Record<string, unknown>) =>
      (
        await api.get<TelegramAdAnalyticsOverviewResponse>(
          "/telegram-ad-sales/analytics/overview",
          { params },
        )
      ).data,
    channelAnalytics: async (
      channelId: string,
      params?: Record<string, unknown>,
    ) =>
      (
        await api.get<TelegramAdChannelAnalyticsResponse>(
          `/telegram-ad-sales/analytics/channels/${channelId}`,
          { params },
        )
      ).data,
    networkAnalytics: async (
      networkId: string,
      params?: Record<string, unknown>,
    ) =>
      (
        await api.get<TelegramAdNetworkAnalyticsResponse>(
          `/telegram-ad-sales/analytics/networks/${networkId}`,
          { params },
        )
      ).data,
    revenueSeries: async (params?: Record<string, unknown>) =>
      (
        await api.get<TelegramAdRevenueSeriesResponse>(
          "/telegram-ad-sales/analytics/revenue-series",
          { params },
        )
      ).data,
    pricingSeries: async (params?: Record<string, unknown>) =>
      (
        await api.get<TelegramAdPricingSeriesResponse>(
          "/telegram-ad-sales/analytics/pricing-series",
          { params },
        )
      ).data,
    inventoryAnalytics: async (params?: Record<string, unknown>) =>
      (
        await api.get<TelegramAdInventoryAnalyticsResponse>(
          "/telegram-ad-sales/analytics/inventory",
          { params },
        )
      ).data,
    analyticsAlerts: async (params?: Record<string, unknown>) =>
      (
        await api.get<TelegramAdAnalyticsAlertsResponse>(
          "/telegram-ad-sales/analytics/alerts",
          { params },
        )
      ).data,
    addPlacement: async (
      saleId: string,
      payload: Record<string, unknown>,
      silent = false,
    ) =>
      (
        await api.post<TelegramAdSale["placements"][number]>(
          `/telegram-ad-sales/${saleId}/placements`,
          payload,
          silent ? silentFeedbackConfig : undefined,
        )
      ).data,
    updatePlacement: async (
      saleId: string,
      placementId: string,
      payload: Record<string, unknown>,
      silent = false,
    ) =>
      (
        await api.patch<TelegramAdSale["placements"][number]>(
          `/telegram-ad-sales/${saleId}/placements/${placementId}`,
          payload,
          silent ? silentFeedbackConfig : undefined,
        )
      ).data,
    reserveSale: async (
      saleId: string,
      payload: Record<string, unknown>,
      silent = false,
    ) =>
      (
        await api.post<TelegramAdSale>(
          `/telegram-ad-sales/${saleId}/reserve`,
          payload,
          silent ? silentFeedbackConfig : undefined,
        )
      ).data,
    confirmSale: async (saleId: string) =>
      (await api.post<TelegramAdSale>(`/telegram-ad-sales/${saleId}/confirm`))
        .data,
    cancelSale: async (saleId: string) =>
      (await api.post<TelegramAdSale>(`/telegram-ad-sales/${saleId}/cancel`))
        .data,
    /** One atomic change of the deal, its placements and its payment; amounts are kept. */
    changeSaleCurrency: async (
      saleId: string,
      payload: { currency: string; accountId: string },
    ) =>
      (
        await api.post<TelegramAdSale>(
          `/telegram-ad-sales/${saleId}/change-currency`,
          payload,
        )
      ).data,
    /** One receipt per lead deal in a single DB transaction; all or nothing. */
    convertDeal: async (id: string, payload: DealPricing) =>
      (await api.patch(`/telegram-ad-sales/${id}/pricing`, payload)).data,
    payLeads: async (payload: {
      idempotencyKey?: string;
      accountId: string;
      currency: string;
      paidAt: string;
      advertiserId?: string;
      /** Either a price and a count of every deal, or one amount for all of them; `amount` and `paidAmount` are what the user saw. */
      unitPrice?: number;
      totalAmount?: number;
      sales: { saleId: string; count?: number; unitPrice?: number; amount?: number; paidAmount?: number }[];
    }) =>
      (await api.post("/telegram-ad-sales/pay-leads", payload)).data,
    createPayment: async (
      saleId: string,
      payload: Record<string, unknown>,
      silent = false,
    ) =>
      (
        await api.post<TelegramAdSalePayment[] | TelegramAdSalePayment>(
          `/telegram-ad-sales/${saleId}/payments`,
          payload,
          silent ? silentFeedbackConfig : undefined,
        )
      ).data,
    listPayments: async (saleId: string) =>
      (
        await api.get<TelegramAdSalePayment[]>(
          `/telegram-ad-sales/${saleId}/payments`,
        )
      ).data,
    updatePayment: async (
      saleId: string,
      paymentId: string,
      payload: Record<string, unknown>,
      silent = false,
    ) =>
      (
        await api.patch<TelegramAdSalePayment>(
          `/telegram-ad-sales/${saleId}/payments/${paymentId}`,
          payload,
          silent ? silentFeedbackConfig : undefined,
        )
      ).data,
    deletePayment: async (
      saleId: string,
      paymentId: string,
      options: import("@telegram-system/shared").DeleteTelegramAdSalePaymentOptions = {},
    ) =>
      (
        await api.delete<
          import("@telegram-system/shared").TelegramAdSalePaymentDeletionResult
        >(`/telegram-ad-sales/${saleId}/payments/${paymentId}`, {
          params: { clearDealAmount: options.clearDealAmount ?? false, expectedUpdatedAt: options.expectedUpdatedAt },
        })
      ).data,
    voidPayment: async (
      saleId: string,
      paymentId: string,
      payload: Record<string, unknown>,
    ) =>
      (
        await api.post<TelegramAdSalePayment>(
          `/telegram-ad-sales/${saleId}/payments/${paymentId}/void`,
          payload,
        )
      ).data,
    createManagedPostFromPlacement: async (
      saleId: string,
      placementId: string,
      payload: Record<string, unknown>,
      silent = false,
    ) =>
      (
        await api.post<TelegramManagedPost>(
          `/telegram-ad-sales/${saleId}/placements/${placementId}/managed-post`,
          payload,
          silent ? silentFeedbackConfig : undefined,
        )
      ).data,
    attachManagedPost: async (
      saleId: string,
      placementId: string,
      payload: {
        managedPostId?: string;
        telegramPostId?: string;
        telegramPostUrl?: string;
      },
      silent = false,
    ) =>
      (
        await api.post(
          `/telegram-ad-sales/${saleId}/placements/${placementId}/attach-managed-post`,
          payload,
          silent ? silentFeedbackConfig : undefined,
        )
      ).data,
    detachManagedPost: async (saleId: string, placementId: string) =>
      (
        await api.post(
          `/telegram-ad-sales/${saleId}/placements/${placementId}/detach-managed-post`,
        )
      ).data,
    schedulePlacement: async (
      saleId: string,
      placementId: string,
      payload: Record<string, unknown>,
      silent = false,
    ) =>
      (
        await api.post(
          `/telegram-ad-sales/${saleId}/placements/${placementId}/schedule`,
          payload,
          silent ? silentFeedbackConfig : undefined,
        )
      ).data,
    scheduleSale: async (saleId: string, payload: Record<string, unknown>) =>
      (await api.post(`/telegram-ad-sales/${saleId}/schedule`, payload)).data,
    recreateScheduledPostsViaBot: async (saleId: string) =>
      (
        await api.post<TelegramAdSale>(
          `/telegram-ad-sales/${saleId}/recreate-scheduled-posts-via-bot`,
        )
      ).data,
    publishPlacement: async (
      saleId: string,
      placementId: string,
      payload: Record<string, unknown>,
    ) =>
      (
        await api.post(
          `/telegram-ad-sales/${saleId}/placements/${placementId}/publish`,
          payload,
        )
      ).data,
    reconcilePublishedPlacement: async (saleId: string, placementId: string) =>
      (await api.post(`/telegram-ad-sales/${saleId}/placements/${placementId}/reconcile-published`, {})).data,
    reschedulePlacement: async (
      saleId: string,
      placementId: string,
      payload: Record<string, unknown>,
    ) =>
      (
        await api.post(
          `/telegram-ad-sales/${saleId}/placements/${placementId}/reschedule`,
          payload,
        )
      ).data,
    cancelPlacement: async (
      saleId: string,
      placementId: string,
      payload?: Record<string, unknown>,
      silent = false,
    ) =>
      (
        await api.post(
          `/telegram-ad-sales/${saleId}/placements/${placementId}/cancel`,
          payload ?? {},
          silent ? silentFeedbackConfig : undefined,
        )
      ).data,
    cancelSalePublications: async (
      saleId: string,
      onProgress: (
        item: TelegramAdSalePublicationDeletionProgress,
        current: number,
        total: number,
      ) => void,
    ) =>
      streamProgressAction<
        TelegramAdSalePublicationDeletionResult,
        TelegramAdSalePublicationDeletionProgress
      >(`/telegram-ad-sales/${saleId}/cancel-publications`, {}, onProgress),
    completePermanentPlacement: async (
      saleId: string,
      placementId: string,
      payload?: Record<string, unknown>,
    ) =>
      (
        await api.post(
          `/telegram-ad-sales/${saleId}/placements/${placementId}/complete-permanent`,
          payload ?? {},
        )
      ).data,
    retryDeletion: async (
      saleId: string,
      placementId: string,
      payload?: Record<string, unknown>,
    ) =>
      (
        await api.post(
          `/telegram-ad-sales/${saleId}/placements/${placementId}/retry-deletion`,
          payload ?? {},
        )
      ).data,
    reconcileSale: async (saleId: string, silent = false) =>
      (
        await api.post<TelegramAdSale>(
          `/telegram-ad-sales/${saleId}/reconcile`,
          undefined,
          silent ? silentFeedbackConfig : undefined,
        )
      ).data,
    saleMetrics: async (saleId: string) =>
      (
        await api.get<TelegramAdSaleMetricsResponse>(
          `/telegram-ad-sales/${saleId}/metrics`,
        )
      ).data,
  };
}
