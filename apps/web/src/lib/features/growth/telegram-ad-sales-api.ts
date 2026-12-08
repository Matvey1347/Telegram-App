import type { PublicationConfirmationDelivery } from "@telegram-system/shared";
import type { AxiosInstance, AxiosRequestConfig } from "axios";
import type {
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
  TelegramAdSaleCheckoutRequest,
  TelegramAdSaleCheckoutResponse,
  TelegramAdSaleCheckoutOperation,
  TelegramAdSaleCheckoutOperationRequest,
  TelegramAdSaleEditWorkflowRequest,
  TelegramAdSalePlacementEditReceipt,
  TelegramAdSalePlacementEditReceiptRequest,
  TelegramAdSaleNativeRescheduleCommand,
  TelegramNativeRescheduleOperation,
  TelegramAdSalePlacementDraftScheduleRequest,
  TelegramAdSalePlacementDraftScheduleOperation,
  TelegramAdSalePriceBatchOperation,
  TelegramAdSaleLocalEditReceipt,
  TelegramAdSaleLocalEditReceiptRequest,
  TelegramAdSalePriceBatchRequest,
  TelegramAdSalePlacementNativePublicationProof,
  TelegramAdSaleEditWorkflowProgress,
  TelegramAdSaleDraft,
  TelegramAdQuotePreviewBatchRequest,
  TelegramAdQuotePreviewBatchResponse,
  TelegramAdSalesListResult,
} from "@telegram-system/shared";
import type { PaginatedResponse, PaginationParams } from "../../api-types";
import {
  assertActiveRequestScope,
  type ApiRequestScope,
  type ScopeBoundRequestConfig,
} from "@/lib/http/api-client";

import { createTelegramAdCrmApi } from "./telegram-ad-crm-api";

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
  ) => Promise<TResult>;
};

export function createTelegramAdSalesApi({
  api,
  getPaginated,
  silentFeedbackConfig,
  streamProgressAction,
}: TelegramAdSalesApiDeps) {
  const placementDraftSchedulePath = (saleId: string, placementId: string) =>
    `/telegram-ad-sales/${encodeURIComponent(saleId)}/placements/${encodeURIComponent(placementId)}/draft-schedule-operations`;
  const localEditReceiptPath = (saleId: string) => `/telegram-ad-sales/${encodeURIComponent(saleId)}/local-edit-receipts`;
  const priceBatchOperationsPath = (saleId: string) => `/telegram-ad-sales/${encodeURIComponent(saleId)}/price-batch-operations`;
  const checkoutOperationsPath = "/telegram-ad-sales/checkout-operations";
  const operationReadConfig = (
    scope: ApiRequestScope,
    signal?: AbortSignal,
  ): ScopeBoundRequestConfig => ({
    ...silentFeedbackConfig,
    expectedScope: scope,
    signal,
    headers: { "X-Bypass-Response-Cache": "1" },
  });
  const operationWriteConfig = (
    scope: ApiRequestScope,
  ): ScopeBoundRequestConfig => ({ ...silentFeedbackConfig, expectedScope: scope });
  return {
    ...createTelegramAdCrmApi(api, getPaginated),
    getWorkspaceSettings: async (scope?: ApiRequestScope) =>
      (
        await api.get<TelegramAdSalesWorkspaceSettings>(
          "/telegram-ad-sales/settings/workspace",
          scope ? operationReadConfig(scope) : undefined,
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
    updatePreferences: async (payload: Record<string, unknown>) =>
      (
        await api.put<TelegramAdSalesMemberPreferences>(
          "/telegram-ad-sales/preferences",
          payload,
          silentFeedbackConfig,
        )
      ).data,
    listSalesPage: async (
      params?: PaginationParams & {
        status?: string;
        advertiserId?: string;
        search?: string;
      },
      signal?: AbortSignal,
    ) =>
      (
        await api.get<TelegramAdSalesListResult>("/telegram-ad-sales", {
          params,
          signal,
        })
      ).data,
    getSale: async (id: string, scope?: ApiRequestScope, signal?: AbortSignal) => {
      const path = `/telegram-ad-sales/${encodeURIComponent(id)}`;
      return (scope
        ? await api.get<TelegramAdSale>(path, operationReadConfig(scope, signal))
        : await api.get<TelegramAdSale>(path)).data;
    },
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
    deleteDraft: async (id: string) => {
      await api.delete(`/telegram-ad-sales/drafts/${id}`);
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
      scope?: ApiRequestScope,
    ) => {
      const feedback = silent ? silentFeedbackConfig : undefined;
      const config: AxiosRequestConfig | ScopeBoundRequestConfig | undefined =
        scope ? { ...feedback, expectedScope: scope } : feedback;
      const { data } = await api.post<TelegramAdSaleCheckoutResponse>(
        "/telegram-ad-sales/checkout", payload, config,
      );
      if (scope) assertActiveRequestScope(scope);
      return data;
    },
    admitCheckoutOperation: async (
      scope: ApiRequestScope,
      payload: TelegramAdSaleCheckoutOperationRequest,
    ) =>
      (
        await api.post<TelegramAdSaleCheckoutOperation>(
          checkoutOperationsPath,
          payload,
          operationWriteConfig(scope),
        )
      ).data,
    listCheckoutOperations: async (scope: ApiRequestScope, signal?: AbortSignal) =>
      (
        await api.get<TelegramAdSaleCheckoutOperation[]>(
          checkoutOperationsPath,
          operationReadConfig(scope, signal),
        )
      ).data,
    getCheckoutOperation: async (
      scope: ApiRequestScope,
      operationId: string,
      signal?: AbortSignal,
    ) =>
      (
        await api.get<TelegramAdSaleCheckoutOperation>(
          `${checkoutOperationsPath}/${encodeURIComponent(operationId)}`,
          operationReadConfig(scope, signal),
        )
      ).data,
    checkCheckoutOperation: async (scope: ApiRequestScope, operationId: string) =>
      (
        await api.post<TelegramAdSaleCheckoutOperation>(
          `${checkoutOperationsPath}/${encodeURIComponent(operationId)}/check`,
          undefined,
          operationWriteConfig(scope),
        )
      ).data,
    admitPlacementNativeReschedule: async (scope: ApiRequestScope,saleId:string,placementId:string,channelId:string,postId:string,payload:TelegramAdSaleNativeRescheduleCommand) => (
      await api.post<TelegramNativeRescheduleOperation>(`/telegram-ad-sales/${encodeURIComponent(saleId)}/placements/${encodeURIComponent(placementId)}/native-reschedule/${encodeURIComponent(channelId)}/${encodeURIComponent(postId)}`,payload,operationWriteConfig(scope))
    ).data,
    listPlacementNativeReschedules: async (scope:ApiRequestScope,saleId:string,signal?:AbortSignal) => (
      await api.get<TelegramNativeRescheduleOperation[]>(`/telegram-ad-sales/${encodeURIComponent(saleId)}/native-reschedule`,operationReadConfig(scope,signal))
    ).data,
    getPlacementNativeReschedule: async (scope:ApiRequestScope,saleId:string,id:string,signal?:AbortSignal) => (
      await api.get<TelegramNativeRescheduleOperation>(`/telegram-ad-sales/${encodeURIComponent(saleId)}/native-reschedule/${encodeURIComponent(id)}`,operationReadConfig(scope,signal))
    ).data,
    cancelPlacementNativeReschedule: async (scope:ApiRequestScope,saleId:string,id:string) => (
      await api.post<TelegramNativeRescheduleOperation>(`/telegram-ad-sales/${encodeURIComponent(saleId)}/native-reschedule/${encodeURIComponent(id)}/cancel`,{},operationWriteConfig(scope))
    ).data,
    editPlacementWithReceipt: async (
      scope: ApiRequestScope,
      saleId: string,
      placementId: string,
      payload: TelegramAdSalePlacementEditReceiptRequest,
    ) => (
      await api.post<TelegramAdSalePlacementEditReceipt>(
        `/telegram-ad-sales/${encodeURIComponent(saleId)}/placements/${encodeURIComponent(placementId)}/edit-receipts`,
        payload,
        operationWriteConfig(scope),
      )
    ).data,
    getPlacementEditReceipt: async (
      scope: ApiRequestScope,
      saleId: string,
      placementId: string,
      clientCommandId: string,
      signal?: AbortSignal,
    ) => (
      await api.get<TelegramAdSalePlacementEditReceipt>(
        `/telegram-ad-sales/${encodeURIComponent(saleId)}/placements/${encodeURIComponent(placementId)}/edit-receipts/${encodeURIComponent(clientCommandId)}`,
        operationReadConfig(scope, signal),
      )
    ).data,
    admitPlacementDraftSchedule: async (
      scope: ApiRequestScope, saleId: string, placementId: string,
      payload: TelegramAdSalePlacementDraftScheduleRequest,
    ) => (
      await api.post<TelegramAdSalePlacementDraftScheduleOperation>(
        placementDraftSchedulePath(saleId, placementId), payload, operationWriteConfig(scope),
      )
    ).data,
    getPlacementDraftSchedule: async (
      scope: ApiRequestScope, saleId: string, placementId: string, commandId: string, signal?: AbortSignal,
    ) => (
      await api.get<TelegramAdSalePlacementDraftScheduleOperation>(
        `${placementDraftSchedulePath(saleId, placementId)}/${encodeURIComponent(commandId)}`,
        operationReadConfig(scope, signal),
      )
    ).data,
    checkPlacementDraftSchedule: async (
      scope: ApiRequestScope, saleId: string, placementId: string, commandId: string,
    ) => (
      await api.post<TelegramAdSalePlacementDraftScheduleOperation>(
        `${placementDraftSchedulePath(saleId, placementId)}/${encodeURIComponent(commandId)}/check`,
        undefined, operationWriteConfig(scope),
      )
    ).data,
    editLocalSaleWithReceipt: async (scope: ApiRequestScope, saleId: string, payload: TelegramAdSaleLocalEditReceiptRequest) => (
      await api.post<TelegramAdSaleLocalEditReceipt>(localEditReceiptPath(saleId),payload,operationWriteConfig(scope))
    ).data,
    getLocalEditReceipt: async (scope: ApiRequestScope,saleId: string,commandId: string,signal?: AbortSignal) => (
      await api.get<TelegramAdSaleLocalEditReceipt>(`${localEditReceiptPath(saleId)}/${encodeURIComponent(commandId)}`,operationReadConfig(scope,signal))
    ).data,
    admitPlacementPriceBatch: async (scope: ApiRequestScope, saleId: string, payload: TelegramAdSalePriceBatchRequest) => (
      await api.post<TelegramAdSalePriceBatchOperation>(priceBatchOperationsPath(saleId), payload, operationWriteConfig(scope))
    ).data,
    getPlacementPriceBatch: async (scope: ApiRequestScope, saleId: string, commandId: string, signal?: AbortSignal) => (
      await api.get<TelegramAdSalePriceBatchOperation>(`${priceBatchOperationsPath(saleId)}/${encodeURIComponent(commandId)}`, operationReadConfig(scope, signal))
    ).data,
    cancelPlacementPriceBatch: async (scope: ApiRequestScope, saleId: string, commandId: string) => (
      await api.post<TelegramAdSalePriceBatchOperation>(`${priceBatchOperationsPath(saleId)}/${encodeURIComponent(commandId)}/cancel`, undefined, operationWriteConfig(scope))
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
    ) =>
      (
        await api.post<TelegramAdQuotePreviewBatchResponse>(
          "/telegram-ad-sales/quotes/preview",
          payload,
          { ...silentFeedbackConfig, signal },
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
        await api.post(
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
        expectedUpdatedAt?: string;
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
    detachManagedPost: async (saleId: string, placementId: string, payload?: { expectedUpdatedAt?: string }) =>
      (
        await api.post(
          `/telegram-ad-sales/${saleId}/placements/${placementId}/detach-managed-post`,
          payload,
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
    checkNativePlacementPublication: async (scope: ApiRequestScope, saleId: string, placementId: string) =>
      (await api.post<TelegramAdSalePlacementNativePublicationProof>(
        `/telegram-ad-sales/${encodeURIComponent(saleId)}/placements/${encodeURIComponent(placementId)}/native-publication/check`,
        undefined,
        operationWriteConfig(scope),
      )).data,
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
    ) =>
      (
        await api.post(
          `/telegram-ad-sales/${saleId}/placements/${placementId}/cancel`,
          payload ?? {},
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
