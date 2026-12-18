import type { AxiosInstance, AxiosRequestConfig } from "axios";
import type {
  BulkActionResultItem,
  PaginatedResponse,
  SyncOperationResult,
  TelegramChannelSyncProgressItem,
} from "@telegram-system/shared";
import type {
  PaginationParams,
  Promo,
  TelegramChannelAnalyticsResponse,
  TelegramChannelSyncNowPayload,
  TelegramInviteLink,
  TelegramInviteLinkOption,
  TelegramInviteLinkHistory,
  TelegramPostAnalyticsItem,
} from "../../api-types";

export type StreamProgressHandler<TItem = BulkActionResultItem> = (
  item: TItem,
  current: number,
  total: number,
) => void;

type PaginatedGetter = <T>(
  path: string,
  params?: Record<string, unknown>,
) => Promise<PaginatedResponse<T>>;

export function createTelegramChannelHelpers({
  api,
  getPaginated,
  streamProgressAction,
  silentFeedbackConfig,
}: {
  api: AxiosInstance;
  getPaginated: PaginatedGetter;
  streamProgressAction: <TResult, TItem = BulkActionResultItem>(
    path: string,
    payload: unknown,
    onProgress: StreamProgressHandler<TItem>,
  ) => Promise<TResult>;
  silentFeedbackConfig: AxiosRequestConfig;
}) {
  return {
    syncTelegramChannelNow: async (
      channelId: string,
      payload: TelegramChannelSyncNowPayload = {},
    ) =>
      (await api.post(`/telegram-channels/${channelId}/sync-now`, payload))
        .data,
    syncTelegramChannelNowWithProgress: (
      channelId: string,
      onProgress: StreamProgressHandler<TelegramChannelSyncProgressItem>,
      payload: TelegramChannelSyncNowPayload = {},
    ) =>
      streamProgressAction<
        SyncOperationResult & Record<string, unknown>,
        TelegramChannelSyncProgressItem
      >(`/telegram-channels/${channelId}/sync-now-stream`, payload, onProgress),
    syncTelegramChannelHistorical: async (
      channelId: string,
      payload: Record<string, unknown>,
    ) =>
      (
        await api.post(
          `/telegram-channels/${channelId}/sync/historical`,
          payload,
        )
      ).data,
    syncTelegramChannelDeep: async (
      channelId: string,
      payload: Record<string, unknown>,
    ) =>
      (await api.post(`/telegram-channels/${channelId}/sync/deep`, payload))
        .data,
    syncTelegramChannelPostMetrics: async (
      channelId: string,
      payload: {
        telegramUserAccountId?: string;
        postLimit?: number;
        messageIds?: string[];
      },
      silent = false,
      workspaceId?: string,
    ) =>
      (
        await api.post(
          `/telegram-channels/${channelId}/sync-posts-metrics`,
          payload,
          { ...(silent ? silentFeedbackConfig : {}), ...(workspaceId ? { headers: { "X-Workspace-Id": workspaceId } } : {}) },
        )
      ).data,
    getTelegramChannelAnalytics: async (
      channelId: string,
      from?: string,
      to?: string,
    ) =>
      (
        await api.get<TelegramChannelAnalyticsResponse>(
          `/telegram-channels/${channelId}/analytics`,
          { params: { from, to } },
        )
      ).data,
    getTelegramChannelPosts: async (
      channelId: string,
      params?: PaginationParams & {
        search?: string;
        from?: string;
        to?: string;
      },
      silent = false,
      workspaceId?: string,
    ) =>
      silent || workspaceId
        ? (
            await api.get<PaginatedResponse<TelegramPostAnalyticsItem>>(
              `/telegram-channels/${channelId}/posts`,
              { ...(silent ? silentFeedbackConfig : {}), params, ...(workspaceId ? { headers: { "X-Workspace-Id": workspaceId } } : {}) },
            )
          ).data
        : getPaginated<TelegramPostAnalyticsItem>(
            `/telegram-channels/${channelId}/posts`,
            params,
          ),
    getAllTelegramChannelPosts: async (channelId: string) =>
      (
        await api.get<
          Array<
            Pick<
              TelegramPostAnalyticsItem,
              "id" | "telegramMessageId" | "postDate" | "text"
            >
          >
        >(`/telegram-channels/${channelId}/posts/select`)
      ).data,
    getTelegramChannelInviteLinks: (
      channelId: string,
      params?: PaginationParams & { search?: string },
    ) =>
      getPaginated<TelegramInviteLink>(
        `/telegram-channels/${channelId}/invite-links`,
        params,
      ),
    getTelegramChannelInviteLinksForSelect: async (
      channelId: string,
      params?: {
        search?: string;
        availableForCampaignId?: string;
        selectedId?: string;
        initial?: boolean;
        all?: boolean;
      },
    ) =>
      (
        await api.get<TelegramInviteLinkOption[]>(
          `/telegram-channels/${channelId}/invite-links/select`,
          { params },
        )
      ).data,
    getTelegramChannelInitialInviteLink: async (
      channelId: string,
      selectedId?: string,
      selectedIds?: string[],
    ) =>
      (
        await api.get<TelegramInviteLinkOption[]>(
          `/telegram-channels/${channelId}/invite-links/select`,
          {
            params: {
              initial: true,
              ...(selectedId ? { selectedId } : {}),
              ...(selectedIds?.length ? { selectedIds } : {}),
            },
            // Nest's query validation receives repeated `selectedIds` values
            // as an array. Axios's bracket format (`selectedIds[]`) instead
            // becomes a different, rejected property.
            paramsSerializer: { indexes: null },
          },
        )
      ).data,
    getAllTelegramChannelInviteLinks: async (
      channelId: string,
      params?: { search?: string },
    ) =>
      (
        await api.get<TelegramInviteLinkOption[]>(
          `/telegram-channels/${channelId}/invite-links/select`,
          { params: { ...params, all: true } },
        )
      ).data,
    getTelegramChannelInviteLinkHistory: async (
      channelId: string,
      inviteLinkId: string,
      limit = 120,
    ) =>
      (
        await api.get<TelegramInviteLinkHistory>(
          `/telegram-channels/${channelId}/invite-links/${inviteLinkId}/history`,
          { params: { limit } },
        )
      ).data,
    getTelegramChannelPromos: async (channelId: string) =>
      (await api.get<Promo[]>(`/telegram-channels/${channelId}/promos`)).data,
  };
}
