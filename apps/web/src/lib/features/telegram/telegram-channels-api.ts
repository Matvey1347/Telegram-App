import type { AxiosInstance, AxiosRequestConfig } from "axios";
import { createTelegramManagedPostsApi } from "./telegram-managed-posts-api";
import { createTelegramInviteLinkMaintenanceApi } from "./telegram-invite-link-maintenance-api";
import type {
  BulkActionResult,
  BulkActionResultItem,
  ManagedPostsSyncResult,
  PaginatedResponse,
  ResetChannelScheduledPostsResult,
  RescheduleChannelScheduledPostProgress,
  RescheduleChannelScheduledPostsPlan,
  RescheduleChannelScheduledPostsResult,
  ScheduleManagedPostsBatchPayload,
  WorkspaceJobAdmission,
  TelegramChannelSyncProgressItem,
  TelegramChannelPerformanceHistory,
  TelegramChannelPerformanceHistoryRange,
  TelegramChannelSystemBotConnection,
  TelegramChannelTrafficAttributionDetail,
  TelegramManagedPostCalendarResult,
  TelegramPostPlannerApplyResult,
  TelegramPostPlannerFormat,
  TelegramPostPlannerPreviewResult,
  TelegramPostPlannerPreviewPayload,
  TelegramPostPlannerSlot,
  TelegramPublishingCapabilities,
  TelegramPostButtonRows,
  TelegramWorkspaceCustomEmojiPacksResponse,
  TelegramWorkspaceFullSyncResult,
  TelegramWorkspaceManualSyncRequest,
  TelegramWorkspaceSyncProgressItem,
  ImportTelegramCustomEmojiPackInput,
  SyncOperationResult,
  TelegramUnifiedImportManifest,
  TelegramUnifiedImportPreview,
  TelegramUnifiedImportProgressItem,
  TelegramUnifiedImportResult,
} from "@telegram-system/shared";
import type {
  ImportedTelegramSource,
  PaginationParams,
  PostGroup,
  TelegramAnalyticsSources,
  TelegramChannel,
  TelegramChannelListResponse,
  TelegramChannelAdAnalysis,
  TelegramChannelAdAnalysisPayload,
  TelegramChannelAudience,
  TelegramChannelAudienceSnapshot,
  TelegramChannelFinancialSummary,
  TelegramChannelImportPayload,
  TelegramChannelBatchImportResult,
  TelegramChannelSelectOption,
  TelegramChannelSourceAccess,
  TelegramInviteLinkHistory,
  TelegramManagedPost,
  TelegramManagedPostLinkTarget,
  TelegramManagedPostsImportPayload,
  TelegramManagedPostsImportProgressItem,
  TelegramManagedPostsImportResult,
  TelegramManagedPostRevision,
  TelegramPost,
  TelegramPostAnalyticsItem,
  Promo,
  TelegramChannelAnalyticsResponse,
  TelegramChannelSyncNowPayload,
  TelegramChannelSyncSelection,
} from "../../api-types";
import type {
  BulkProgressHandler,
  StreamBatchItem,
  StreamBatchResult,
  StreamProgressHandler,
} from "./telegram-stream-types";

export type {
  BulkProgressHandler,
  StreamBatchItem,
  StreamBatchResult,
  StreamProgressHandler,
} from "./telegram-stream-types";

type PaginatedGetter = <T>(
  path: string,
  params?: Record<string, unknown>,
) => Promise<PaginatedResponse<T>>;
type AllPaginatedGetter = <T>(
  path: string,
  params?: Record<string, unknown>,
) => Promise<T[]>;
type CrudFactory = <T>(path: string) => {
  list: () => Promise<T[]>;
  get: (id: string) => Promise<T>;
  create: (payload: Record<string, unknown>) => Promise<T>;
  update: (id: string, payload: Record<string, unknown>) => Promise<T>;
  remove: (id: string) => Promise<T>;
};

export function createTelegramChannelsApi({
  api,
  crud,
  getPaginated,
  getAllPaginatedItems,
  streamBulkAction,
  streamProgressAction,
  silentFeedbackConfig,
  quietMutationConfig,
}: {
  api: AxiosInstance;
  crud: CrudFactory;
  getPaginated: PaginatedGetter;
  getAllPaginatedItems: AllPaginatedGetter;
  streamBulkAction: (
    path: string,
    payload: unknown,
    onProgress: BulkProgressHandler,
  ) => Promise<BulkActionResult>;
  streamProgressAction: <TResult, TItem = BulkActionResultItem>(
    path: string,
    payload: unknown,
    onProgress: StreamProgressHandler<TItem>,
    options?: { signal?: AbortSignal; headers?: Record<string, string> },
  ) => Promise<TResult>;
  silentFeedbackConfig: AxiosRequestConfig;
  quietMutationConfig: AxiosRequestConfig;
}) {
  const telegramChannelsApi = { ...createTelegramInviteLinkMaintenanceApi(api, quietMutationConfig),
    previewUnifiedImport: async (
      channelId: string,
      manifest: TelegramUnifiedImportManifest,
    ) =>
      (
        await api.post<TelegramUnifiedImportPreview>(
          `/telegram-channels/${channelId}/unified-import/preview`,
          manifest,
          silentFeedbackConfig,
        )
      ).data,
    applyUnifiedImportWithProgress: async (
      channelId: string,
      manifest: TelegramUnifiedImportManifest,
      manifestHash: string,
      onProgress: StreamProgressHandler<TelegramUnifiedImportProgressItem>,
      options?: { signal?: AbortSignal },
    ) =>
      streamProgressAction<
        TelegramUnifiedImportResult,
        TelegramUnifiedImportProgressItem
      >(
        `/telegram-channels/${channelId}/unified-import/apply-stream`,
        manifest,
        onProgress,
        {
          ...options,
          headers: { "X-Manifest-Hash": manifestHash },
        },
      ),
    ...crud<TelegramChannel>("/telegram-channels"),
    select: async (params?: {
      canPostMessagesOnly?: boolean;
      owned?: boolean;
    }, workspaceId?: string) =>
      (
        await api.get<TelegramChannelSelectOption[]>(
          "/telegram-channels/select",
          { params, ...(workspaceId ? { headers: { "X-Workspace-Id": workspaceId } } : {}) },
        )
      ).data,
    listPage: async (params?: PaginationParams) =>
      getPaginated<TelegramChannel>("/telegram-channels", params),
    listWithCounts: async (
      lifecycle: "active" | "archive" = "active",
      owned?: boolean,
      fresh = false,
      displayCurrency?: string,
    ) =>
      (
        await api.get<TelegramChannelListResponse>("/telegram-channels", {
          ...(fresh ? { headers: { "X-Bypass-Response-Cache": "1" } } : {}),
          params: {
            archived: lifecycle === "archive",
            owned,
            displayCurrency,
            page: 1, pageSize: 100,
          },
        })
      ).data,
    list: async () =>
      getAllPaginatedItems<TelegramChannel>("/telegram-channels"),
    trafficAttribution: async (channelId: string) =>
      (
        await api.get<TelegramChannelTrafficAttributionDetail>(
          `/telegram-channels/${channelId}/traffic-attribution`,
        )
      ).data,
    listOwned: async () =>
      getAllPaginatedItems<TelegramChannel>("/telegram-channels", {
        owned: true,
      }),
    syncWorkspaceChannels: async (selection: TelegramChannelSyncSelection) =>
      (
        await api.post<TelegramWorkspaceFullSyncResult>(
          "/telegram-sync/workspace-channels/run",
          { selection } satisfies TelegramWorkspaceManualSyncRequest,
          quietMutationConfig,
        )
      ).data,
    syncWorkspaceChannelsWithProgress: async (
      selection: TelegramChannelSyncSelection,
      onProgress: StreamProgressHandler<TelegramWorkspaceSyncProgressItem>,
    ) =>
      streamProgressAction<
        TelegramWorkspaceFullSyncResult,
        TelegramWorkspaceSyncProgressItem
      >(
        "/telegram-sync/workspace-channels/run-stream",
        { selection } satisfies TelegramWorkspaceManualSyncRequest,
        onProgress,
      ),
    checkSystemBotAccess: async (channelId: string) =>
      (
        await api.post<TelegramChannelSystemBotConnection>(
          `/telegram-channels/${channelId}/system-bot-access/check`,
        )
      ).data,
    archive: async (id: string) =>
      (await api.post<TelegramChannel>(`/telegram-channels/${id}/archive`))
        .data,
    restore: async (id: string) =>
      (await api.post<TelegramChannel>(`/telegram-channels/${id}/restore`))
        .data,
    customEmojiPacks: async () =>
      (
        await api.get<TelegramWorkspaceCustomEmojiPacksResponse>(
          "/telegram-custom-emoji-packs",
        )
      ).data,
    resolveCustomEmojiDocuments: (
      documentIds: string[],
      onProgress: StreamProgressHandler<{
        documentId: string;
        status: "loaded" | "cached" | "failed";
        message: string;
        pack?: TelegramWorkspaceCustomEmojiPacksResponse["packs"][number];
      }>,
      signal?: AbortSignal,
    ) =>
      streamProgressAction<
        TelegramWorkspaceCustomEmojiPacksResponse,
        {
          documentId: string;
          status: "loaded" | "cached" | "failed";
          message: string;
          pack?: TelegramWorkspaceCustomEmojiPacksResponse["packs"][number];
        }
      >(
        "/telegram-custom-emoji-packs/resolve",
        { documentIds },
        onProgress,
        signal ? { signal } : undefined,
      ),
    importCustomEmojiPack: async (
      payload: ImportTelegramCustomEmojiPackInput,
    ) =>
      (
        await api.post<TelegramWorkspaceCustomEmojiPacksResponse>(
          "/telegram-custom-emoji-packs/import",
          payload,
        )
      ).data,
    detachCustomEmojiPack: async (packId: string) =>
      (
        await api.delete<TelegramWorkspaceCustomEmojiPacksResponse>(
          `/telegram-custom-emoji-packs/${packId}`,
        )
      ).data,
    refreshCustomEmojiPack: async (packId: string) =>
      (
        await api.post<TelegramWorkspaceCustomEmojiPacksResponse>(
          `/telegram-custom-emoji-packs/${packId}/refresh`,
        )
      ).data,
    updateQuiet: async (id: string, payload: Record<string, unknown>) =>
      (
        await api.patch<TelegramChannel>(
          `/telegram-channels/${id}`,
          payload,
          silentFeedbackConfig,
        )
      ).data,
    import: async (payload: TelegramChannelImportPayload) =>
      (
        await api.post<ImportedTelegramSource>(
          "/telegram-channels/import",
          payload,
          quietMutationConfig,
        )
      ).data,
    importWithProgress: async (
      payload: TelegramChannelImportPayload,
      onProgress: StreamProgressHandler<{ message?: string }>,
    ) =>
      streamProgressAction<ImportedTelegramSource, { message?: string }>(
        "/telegram-channels/import-stream",
        payload,
        onProgress,
      ),
    importBatchWithProgress: async (
      inputs: string[],
      onProgress: StreamProgressHandler<{
        input: string;
        success: boolean;
        channelId?: string;
        error?: string;
      }>,
    ) =>
      streamProgressAction<
        TelegramChannelBatchImportResult,
        {
          input: string;
          success: boolean;
          channelId?: string;
          error?: string;
        }
      >("/telegram-channels/import-batch-stream", { inputs }, onProgress),
    export: async (id: string, sections: string[], displayCurrency?: string) =>
      (
        await api.get<Blob>(`/telegram-channels/${id}/export`, {
          params: { sections: sections.join(","), displayCurrency },
          responseType: "blob",
        })
      ).data,
    gptContext: async (id: string) =>
      (
        await api.get<Blob>(`/telegram-channels/${id}/gpt-context`, {
          responseType: "blob",
        })
      ).data,
    calendarPlanInstruction: async (id: string) =>
      (
        await api.get<Blob>(`/telegram-channels/${id}/gpt-context`, {
          params: { purpose: "calendar-plan" },
          responseType: "blob",
        })
      ).data,
    unifiedImportContext: async (id: string) =>
      (
        await api.get<Blob>(`/telegram-channels/${id}/gpt-context`, {
          params: { purpose: "unified-import" },
          responseType: "blob",
        })
      ).data,
    sources: async (id: string) =>
      (
        await api.get<TelegramChannelSourceAccess[]>(
          `/telegram-channels/${id}/sources`,
        )
      ).data,
    setPublishers: async (id: string, botSourceIds: string[]) =>
      (
        await api.put<TelegramChannelSourceAccess[]>(
          `/telegram-channels/${id}/publishers`,
          { botSourceIds },
        )
      ).data,
    analyticsSources: async (id: string) =>
      (
        await api.get<TelegramAnalyticsSources>(
          `/telegram-channels/${id}/analytics-sources`,
        )
      ).data,
    audience: async (id: string) =>
      (
        await api.get<TelegramChannelAudience>(
          `/telegram-channels/${id}/audience`,
        )
      ).data,
    createAudienceSnapshot: async (id: string) =>
      (
        await api.post<TelegramChannelAudienceSnapshot>(
          `/telegram-channels/${id}/audience-snapshot`,
        )
      ).data,
    audienceSnapshots: async (id: string, limit?: number) =>
      (
        await api.get<TelegramChannelAudienceSnapshot[]>(
          `/telegram-channels/${id}/audience-snapshots`,
          { params: limit ? { limit } : undefined },
        )
      ).data,
    performanceHistory: async (
      id: string,
      range: TelegramChannelPerformanceHistoryRange = "7d",
    ) =>
      (
        await api.get<TelegramChannelPerformanceHistory>(
          `/telegram-channels/${id}/performance-history`,
          { params: { range } },
        )
      ).data,
    periodComparison: async (
      id: string,
      period?: { dateFrom?: string; dateTo?: string },
    ) =>
      (
        await api.get<import("@telegram-system/shared").TelegramChannelPeriodComparison>(
          `/telegram-channels/${id}/period-comparison`,
          { params: period },
        )
      ).data,
    financialSummary: async (id: string, displayCurrency?: string) =>
      (
        await api.get<TelegramChannelFinancialSummary>(
          `/telegram-channels/${id}/financial-summary`, { params: { displayCurrency } },
        )
      ).data,
    ...createTelegramManagedPostsApi({
      api,
      silentFeedbackConfig,
      streamProgressAction,
    }),
    postGroupsPage: async (
      params?: PaginationParams & {
        telegramChannelId?: string;
        search?: string;
        archived?: boolean;
      },
    ) => getPaginated<PostGroup>("/telegram-channels/post-groups", params),
    postGroupSummaries: async (channelId: string) =>
      (
        await api.get<PostGroup[]>(
          `/telegram-channels/${channelId}/post-group-summaries`,
        )
      ).data,
    postGroup: async (groupId: string) =>
      (await api.get<PostGroup>(`/telegram-channels/post-groups/${groupId}`))
        .data,
    createPostGroup: async (
      payload: {
        telegramChannelId: string;
        title: string;
        description?: string | null;
        icon?: string | null;
        createdByMemberId?: string | null;
        statusNumberingEnabled?: boolean;
        postIds?: string[];
      },
      background = false,
    ) =>
      (
        await api.post<PostGroup>(
          "/telegram-channels/post-groups",
          payload,
          background ? silentFeedbackConfig : undefined,
        )
      ).data,
    importPostGroupsWithProgress: async (
      groups: Array<{
        telegramChannelId: string;
        title: string;
        description?: string | null;
        icon?: string | null;
        createdByMemberId?: string | null;
        statusNumberingEnabled?: boolean;
        postIds?: string[];
      }>,
      onProgress: StreamProgressHandler<StreamBatchItem>,
    ) =>
      streamProgressAction<StreamBatchResult, StreamBatchItem>(
        "/telegram-channels/post-groups/import-stream",
        { groups },
        onProgress,
      ),
    updatePostGroup: async (
      groupId: string,
      payload: {
        title?: string;
        description?: string | null;
        icon?: string | null;
        statusNumberingEnabled?: boolean;
        archived?: boolean;
      },
    ) =>
      (
        await api.patch<PostGroup>(
          `/telegram-channels/post-groups/${groupId}`,
          payload,
        )
      ).data,
    deletePostGroup: async (groupId: string) =>
      (await api.delete<PostGroup>(`/telegram-channels/post-groups/${groupId}`))
        .data,
    addPostsToGroup: async (
      groupId: string,
      postIds: string[],
      background = false,
    ) =>
      (
        await api.post<PostGroup>(
          `/telegram-channels/post-groups/${groupId}/posts`,
          { postIds },
          background ? silentFeedbackConfig : undefined,
        )
      ).data,
    removePostFromGroup: async (
      groupId: string,
      postId: string,
      background = false,
    ) =>
      (
        await api.delete<PostGroup>(
          `/telegram-channels/post-groups/${groupId}/posts/${postId}`,
          background ? silentFeedbackConfig : undefined,
        )
      ).data,
    reorderPostGroup: async (
      groupId: string,
      orderedPostIds: string[],
      background = false,
    ) =>
      (
        await api.post<PostGroup>(
          `/telegram-channels/post-groups/${groupId}/reorder`,
          { orderedPostIds },
          background ? silentFeedbackConfig : undefined,
        )
      ).data,
    movePostGroup: async (
      groupId: string,
      targetTelegramChannelId: string,
      background = false,
      onProgress?: BulkProgressHandler,
    ) =>
      onProgress
        ? streamBulkAction(
            `/telegram-channels/post-groups/${groupId}/move-channel-stream`,
            { targetTelegramChannelId },
            onProgress,
          )
        : (
            await api.post<BulkActionResult & { group: PostGroup }>(
              `/telegram-channels/post-groups/${groupId}/move-channel`,
              { targetTelegramChannelId },
              background ? silentFeedbackConfig : undefined,
            )
          ).data,
    publishPostGroup: async (
      groupId: string,
      payload: {
        includeScheduled?: boolean;
        includeFailed?: boolean;
        republishPublished?: boolean;
      } = {},
      background = false,
      onProgress?: BulkProgressHandler,
    ) =>
      onProgress
        ? streamBulkAction(
            `/telegram-channels/post-groups/${groupId}/publish-all-stream`,
            payload,
            onProgress,
          )
        : (
            await api.post<BulkActionResult>(
              `/telegram-channels/post-groups/${groupId}/publish-all`,
              payload,
              background ? silentFeedbackConfig : undefined,
            )
          ).data,
    resetPostGroupToDrafts: async (
      groupId: string,
      background = false,
      onProgress?: BulkProgressHandler,
    ) =>
      onProgress
        ? streamBulkAction(
            `/telegram-channels/post-groups/${groupId}/reset-drafts-stream`,
            {},
            onProgress,
          )
        : (
            await api.post<BulkActionResult>(
              `/telegram-channels/post-groups/${groupId}/reset-drafts`,
              {},
              background ? silentFeedbackConfig : undefined,
            )
          ).data,
    schedulePostGroupSequence: async (
      groupId: string,
      payload: {
        startDate: string;
        time: string;
        intervalDays: number;
        timezone?: string;
        includeDraftsOnly?: boolean;
        overwriteExistingScheduled?: boolean;
        includeFailed?: boolean;
      },
      background = false,
      onProgress?: BulkProgressHandler,
    ) =>
      onProgress
        ? streamBulkAction(
            `/telegram-channels/post-groups/${groupId}/schedule-sequence-stream`,
            payload,
            onProgress,
          )
        : (
            await api.post<BulkActionResult>(
              `/telegram-channels/post-groups/${groupId}/schedule-sequence`,
              payload,
              background ? silentFeedbackConfig : undefined,
            )
          ).data,
    publishManagedPost: async (
      channelId: string,
      postId: string,
      longTextMode?: "IMAGES_THEN_TEXT" | "CAPTION_THEN_TEXT",
      _background = false,
      onProgress?: StreamProgressHandler<{ stage: string; message?: string }>,
    ) =>
      streamProgressAction<
        TelegramManagedPost,
        { stage: string; message?: string }
      >(
        `/telegram-channels/${channelId}/managed-posts/${postId}/publish-stream`,
        { longTextMode },
        onProgress ?? (() => undefined),
      ),
    scheduleManagedPost: async (
      channelId: string,
      postId: string,
      scheduledAt: string,
      longTextMode?: "IMAGES_THEN_TEXT" | "CAPTION_THEN_TEXT",
      _background = false,
      publicationSlotId?: string,
      onProgress?: StreamProgressHandler<{
        stage: string;
        message?: string;
      }>,
      /** The draft a person looked at: refused if it changed or the time is taken. */
      reviewedDraftUpdatedAt?: string,
    ) =>
      streamProgressAction<
        TelegramManagedPost,
        { stage: string; message?: string }
      >(
        `/telegram-channels/${channelId}/managed-posts/${postId}/schedule-stream`,
        { scheduledAt, longTextMode, publicationSlotId, reviewedDraftUpdatedAt },
        onProgress ?? (() => undefined),
      ),
    /** The draft takes the time of the scheduled post, which returns to drafts. */
    replaceScheduledPost: (
      channelId: string,
      postId: string,
      body: { draftId: string; draftUpdatedAt: string; scheduledAt: string },
    ) =>
      streamProgressAction<TelegramManagedPost, { stage: string }>(
        `/telegram-channels/${channelId}/managed-posts/${postId}/replace-stream`,
        body,
        () => undefined,
      ),
    returnManagedPostToDraft: async (channelId: string, postId: string) =>
      (
        await api.post<TelegramManagedPost>(
          `/telegram-channels/${channelId}/managed-posts/${postId}/return-to-draft`,
        )
      ).data,
    recoverMissingPostToBot: async (channelId: string, postId: string) =>
      (await api.post<{ ok: true }>(`/telegram-channels/${channelId}/managed-posts/${postId}/recover-missing-to-bot`)).data,
    resetChannelScheduledPostsToDrafts: async (channelId: string, postIds: string[]) =>
      (
        await api.post<ResetChannelScheduledPostsResult>(
          `/telegram-channels/${channelId}/managed-posts/reset-scheduled-to-drafts`, { postIds },
        )
      ).data,
    rescheduleChannelScheduledPosts: async (
      channelId: string,
      postIds: string[],
      onProgress: StreamProgressHandler<RescheduleChannelScheduledPostProgress>,
      options?: { signal?: AbortSignal; onHeartbeat?: () => void },
    ) =>
      streamProgressAction<
        RescheduleChannelScheduledPostsResult,
        RescheduleChannelScheduledPostProgress
      >(
        `/telegram-channels/${channelId}/managed-posts/reschedule-all-stream`,
        { postIds },
        onProgress,
        options,
      ),
    listChannelRescheduleCandidates: async (channelId: string) =>
      (
        await api.get<RescheduleChannelScheduledPostsPlan>(
          `/telegram-channels/${channelId}/reschedule-managed-posts-plan`,
        )
      ).data,
    /** Plans the posts as a server job: it goes on when the page is closed. */
    scheduleManagedPostsBatchJob: async (
      channelId: string,
      payload: ScheduleManagedPostsBatchPayload,
      idempotencyKey: string,
    ) =>
      (
        await api.post<WorkspaceJobAdmission>(
          `/telegram-channels/${channelId}/managed-posts/schedule-batch-jobs`,
          payload,
          {
            ...silentFeedbackConfig,
            headers: { "Idempotency-Key": idempotencyKey },
          },
        )
      ).data,
    deleteManagedPost: async (channelId: string, postId: string) =>
      (
        await api.delete<TelegramManagedPost>(
          `/telegram-channels/${channelId}/managed-posts/${postId}`,
        )
      ).data,
    /** Refuses a post that has gone out. An API without this address deletes nothing (404). */
    deleteUnpublishedManagedPost: async (channelId: string, postId: string) =>
      (
        await api.delete<TelegramManagedPost>(
          `/telegram-channels/${channelId}/managed-posts/${postId}/unpublished`,
        )
      ).data,
    deleteManagedPosts: async (
      channelId: string,
      postIds: string[],
      onProgress?: BulkProgressHandler,
    ) =>
      onProgress
        ? streamBulkAction(
            `/telegram-channels/${channelId}/managed-posts/delete-batch-stream`,
            { postIds },
            onProgress,
          )
        : (
            await api.post<BulkActionResult>(
              `/telegram-channels/${channelId}/managed-posts/delete-batch`,
              { postIds },
              silentFeedbackConfig,
            )
          ).data,
    adAnalyses: async (channelId: string) =>
      (
        await api.get<TelegramChannelAdAnalysis[]>(
          `/telegram-channels/${channelId}/ad-analyses`,
        )
      ).data,
    createAdAnalysis: async (
      channelId: string,
      payload: TelegramChannelAdAnalysisPayload,
    ) =>
      (
        await api.post<TelegramChannelAdAnalysis>(
          `/telegram-channels/${channelId}/ad-analyses`,
          payload,
        )
      ).data,
    updateAdAnalysis: async (
      channelId: string,
      analysisId: string,
      payload: Partial<TelegramChannelAdAnalysisPayload>,
    ) =>
      (
        await api.patch<TelegramChannelAdAnalysis>(
          `/telegram-channels/${channelId}/ad-analyses/${analysisId}`,
          payload,
        )
      ).data,
    deleteAdAnalysis: async (channelId: string, analysisId: string) =>
      (
        await api.delete<TelegramChannelAdAnalysis>(
          `/telegram-channels/${channelId}/ad-analyses/${analysisId}`,
        )
      ).data,
    updatePostManualMetrics: async (
      channelId: string,
      postId: string,
      payload: {
        manualOwnViews?: number;
        manualOwnReactions?: number;
        excludeFromAnalytics?: boolean;
      },
    ) =>
      (
        await api.patch<TelegramPost>(
          `/telegram-channels/${channelId}/posts/${postId}/manual-metrics`,
          payload,
        )
      ).data,
  };
  return telegramChannelsApi;
}
