import type { AxiosInstance, AxiosRequestConfig } from "axios";
import type {
  CrmManualSalesStatus,
  TelegramLeadRotationClient,
  TelegramAdCrmAdvertiserListItem,
  TelegramAdvertiser,
  TelegramAdvertiserLeadPrice,
  TelegramAdvertiserChannel,
  TelegramAdvertiserChannelCreatives,
  TelegramAdvertiserChannelInput,
  TelegramAdvertiserChannelPage,
  TelegramClientLeadPrice,
  TelegramAdvertiserLink,
  TelegramAdvertiserLinkInput,
  TelegramAdvertiserRegionalGrid,
  TelegramRegionalGridEdit,
  TelegramRegionalInspection,
  TelegramAdvertiserActivity,
  TelegramAdvertiserContact,
  TelegramAdvertiserTask,
  TelegramAdCrmMemberSettings,
  TelegramAdCrmWorkspaceSettings,
  TelegramAdCrmAdvertiserSortBy,
  TelegramAdCrmSortDirection,
} from "@telegram-system/shared";
import type { PaginatedResponse, PaginationParams } from "../../api-types";

const advertiserChannels = (id: string) => `/telegram-ad-sales/advertisers/${encodeURIComponent(id)}/channels`;
const regionalGrids = (id: string) => `/telegram-ad-sales/advertisers/${encodeURIComponent(id)}/regional-grids`;

export function createTelegramAdCrmApi(
  api: AxiosInstance,
  getPaginated: <T>(
    path: string,
    params?: Record<string, unknown>,
  ) => Promise<PaginatedResponse<T>>,
  silentFeedbackConfig?: AxiosRequestConfig,
) {
  return {
    listLeadRotation: async (q?: string, selectedId?: string) => (await api.get<TelegramLeadRotationClient[]>("/telegram-ad-sales/lead-rotation", { params: { q: q || undefined, selectedId: selectedId || undefined } })).data,
    listCrmAdvertisers: async (
      params?: PaginationParams & {
        displayCurrency?: string;
        search?: string;
        status?: string;
        lifecycleStage?: string;
        ownerMemberId?: string;
        archived?: boolean;
        sortBy?: TelegramAdCrmAdvertiserSortBy;
        sortDirection?: TelegramAdCrmSortDirection;
      },
    ) =>
      getPaginated<TelegramAdCrmAdvertiserListItem>(
        "/telegram-ad-sales/crm/advertisers",
        params,
      ),
    listAdvertisers: async (
      params?: PaginationParams & {
        search?: string;
        status?: string;
        lifecycleStage?: string;
        ownerMemberId?: string;
        archived?: boolean;
      },
    ) =>
      getPaginated<TelegramAdvertiser>(
        "/telegram-ad-sales/advertisers",
        params,
      ),
    searchAdvertisers: async (params: { q: string; limit?: number; manualSalesStatus?: CrmManualSalesStatus }, workspaceId?: string) =>
      (
        await api.get<TelegramAdvertiser[]>(
          "/telegram-ad-sales/advertisers/search",
          { params, ...(workspaceId ? { headers: { "X-Workspace-Id": workspaceId } } : {}) },
        )
      ).data,
    getAdvertiserLastLeadPrice: async (id: string, currency?: string) =>
      (
        await api.get<TelegramAdvertiserLeadPrice>(
          `/telegram-ad-sales/advertisers/${encodeURIComponent(id)}/last-lead-price`,
          { params: currency ? { currency } : undefined },
        )
      ).data,
    getAdvertiser: async (id: string) =>
      (
        await api.get<TelegramAdvertiser>(
          `/telegram-ad-sales/advertisers/${id}`,
        )
      ).data,
    createAdvertiser: async (payload: Record<string, unknown>) =>
      (
        await api.post<TelegramAdvertiser>(
          "/telegram-ad-sales/advertisers",
          payload,
        )
      ).data,
    updateAdvertiser: async (id: string, payload: Record<string, unknown>) =>
      (
        await api.patch<TelegramAdvertiser>(
          `/telegram-ad-sales/advertisers/${id}`,
          payload,
        )
      ).data,
    archiveAdvertiser: async (id: string) =>
      (
        await api.post<TelegramAdvertiser>(
          `/telegram-ad-sales/advertisers/${id}/archive`,
        )
      ).data,
    restoreAdvertiser: async (id: string) =>
      (
        await api.post<TelegramAdvertiser>(
          `/telegram-ad-sales/advertisers/${id}/restore`,
        )
      ).data,
    listAdvertiserLinks: async (id: string, archived = false, forSale = false) =>
      (
        await api.get<TelegramAdvertiserLink[]>(
          `/telegram-ad-sales/advertisers/${encodeURIComponent(id)}/links`,
          { params: archived ? { archived } : forSale ? { forSale } : undefined },
        )
      ).data,
    createAdvertiserLink: async (id: string, payload: TelegramAdvertiserLinkInput) =>
      (
        await api.post<TelegramAdvertiserLink>(
          `/telegram-ad-sales/advertisers/${encodeURIComponent(id)}/links`,
          payload,
        )
      ).data,
    updateAdvertiserLink: async (
      id: string,
      linkId: string,
      payload: Partial<TelegramAdvertiserLinkInput>,
    ) =>
      (
        await api.patch<TelegramAdvertiserLink>(
          `/telegram-ad-sales/advertisers/${encodeURIComponent(id)}/links/${linkId}`,
          payload,
        )
      ).data,
    archiveAdvertiserLink: async (id: string, linkId: string) =>
      (
        await api.post<TelegramAdvertiserLink>(
          `/telegram-ad-sales/advertisers/${encodeURIComponent(id)}/links/${linkId}/archive`,
        )
      ).data,
    restoreAdvertiserLink: async (id: string, linkId: string) =>
      (
        await api.post<TelegramAdvertiserLink>(
          `/telegram-ad-sales/advertisers/${encodeURIComponent(id)}/links/${linkId}/restore`,
        )
      ).data,
    deleteAdvertiserLink: async (id: string, linkId: string) =>
      (await api.delete<{ id: string }>(`/telegram-ad-sales/advertisers/${encodeURIComponent(id)}/links/${linkId}`, silentFeedbackConfig)).data,
    getClientLeadPrice: async (id: string) =>
      (await api.get<TelegramClientLeadPrice>(`/telegram-ad-sales/advertisers/${encodeURIComponent(id)}/lead-price`)).data,
    setClientLeadPrice: async (id: string, price: string | null, currency: string | null) =>
      (await api.patch<TelegramClientLeadPrice>(`/telegram-ad-sales/advertisers/${encodeURIComponent(id)}/lead-price`, { price, currency })).data,
    listAdvertiserChannelPages: async (id: string, channelId?: string) =>
      (await api.get<TelegramAdvertiserChannelPage[]>(`${advertiserChannels(id)}/pages`, { params: channelId ? { channelId } : undefined })).data,
    listRegionalGrids: async (id: string) =>
      (await api.get<TelegramAdvertiserRegionalGrid[]>(regionalGrids(id))).data,
    createRegionalGridDraft: async (id: string) =>
      (await api.post<{ id: string }>(`${regionalGrids(id)}/drafts`, {}, silentFeedbackConfig)).data,
    inspectRegionalChannel: async (id: string, draftId: string, input: { url: string; title: string }) =>
      (await api.post<TelegramRegionalInspection>(`${regionalGrids(id)}/drafts/${encodeURIComponent(draftId)}/inspect`, input, silentFeedbackConfig)).data,
    finalizeRegionalGrid: async (id: string, draftId: string, entries: TelegramRegionalGridEdit[], primary: number) =>
      (await api.post<{ id: string }>(`${regionalGrids(id)}/drafts/${encodeURIComponent(draftId)}/finalize`, { entries, primary }, silentFeedbackConfig)).data,
    setRegionalGridPrimary: async (id: string, gridId: string, channelId: string) =>
      (await api.patch(`${regionalGrids(id)}/${encodeURIComponent(gridId)}/primary`, { channelId }, silentFeedbackConfig)).data,
    deleteAdvertiserChannel: async (id: string, channelId: string) =>
      (await api.delete<{ id: string }>(`${advertiserChannels(id)}/${channelId}`, silentFeedbackConfig)).data,
    listAdvertiserChannels: async (id: string, archived = false) =>
      (
        await api.get<TelegramAdvertiserChannel[]>(advertiserChannels(id), {
          params: archived ? { archived } : undefined,
        })
      ).data,
    // "Name the channel" is a step of the form, which shows every refusal itself.
    createAdvertiserChannel: async (id: string, payload: TelegramAdvertiserChannelInput) =>
      (await api.post<TelegramAdvertiserChannel>(advertiserChannels(id), payload, silentFeedbackConfig)).data,
    renameAdvertiserChannel: async (id: string, channelId: string, title: string) =>
      (await api.patch<TelegramAdvertiserChannel>(`${advertiserChannels(id)}/${channelId}`, { title })).data,
    setAdvertiserChannelLeadPrice: async (id: string, channelId: string, price: string | null, currency: string | null) =>
      (await api.patch<TelegramAdvertiserChannel>(`${advertiserChannels(id)}/${channelId}/lead-price`, { price, currency })).data,
    getAdvertiserChannelCreatives: async (id: string, channelId: string) =>
      (await api.get<TelegramAdvertiserChannelCreatives>(`${advertiserChannels(id)}/${channelId}/creatives`)).data,
    setAdvertiserChannelPromoType: async (id: string, channelId: string, promoType: string | null) =>
      (await api.patch<TelegramAdvertiserChannelCreatives>(`${advertiserChannels(id)}/${channelId}/creatives`, { promoType })).data,
    archiveAdvertiserChannel: async (id: string, channelId: string) =>
      (await api.post<TelegramAdvertiserChannel>(`${advertiserChannels(id)}/${channelId}/archive`)).data,
    restoreAdvertiserChannel: async (id: string, channelId: string) =>
      (await api.post<TelegramAdvertiserChannel>(`${advertiserChannels(id)}/${channelId}/restore`)).data,
    addAdvertiserContact: async (
      id: string,
      payload: Record<string, unknown>,
    ) =>
      (
        await api.post<TelegramAdvertiserContact>(
          `/telegram-ad-sales/advertisers/${id}/contacts`,
          payload,
        )
      ).data,
    setPrimaryAdvertiserContact: async (id: string, contactId: string) =>
      (
        await api.post<TelegramAdvertiserContact>(
          `/telegram-ad-sales/advertisers/${id}/contacts/${contactId}/set-primary`,
        )
      ).data,
    listAdvertiserActivities: async (id: string, params?: PaginationParams) =>
      getPaginated<TelegramAdvertiserActivity>(
        `/telegram-ad-sales/advertisers/${id}/activities`,
        params,
      ),
    createAdvertiserActivity: async (
      id: string,
      payload: Record<string, unknown>,
    ) =>
      (
        await api.post<TelegramAdvertiserActivity>(
          `/telegram-ad-sales/advertisers/${id}/activities`,
          payload,
        )
      ).data,
    createAdvertiserNote: async (
      id: string,
      payload: Record<string, unknown>,
    ) =>
      (
        await api.post<TelegramAdvertiserActivity>(
          `/telegram-ad-sales/advertisers/${id}/notes`,
          payload,
        )
      ).data,
    listCrmTasks: async (
      params?: PaginationParams & {
        advertiserId?: string;
        assignedMemberId?: string;
        status?: string;
        type?: string;
      },
    ) =>
      getPaginated<TelegramAdvertiserTask>(
        "/telegram-ad-sales/crm/tasks",
        params,
      ),
    createAdvertiserTask: async (
      id: string,
      payload: Record<string, unknown>,
    ) =>
      (
        await api.post<TelegramAdvertiserTask>(
          `/telegram-ad-sales/advertisers/${id}/tasks`,
          payload,
        )
      ).data,
    updateCrmTask: async (taskId: string, payload: Record<string, unknown>) =>
      (
        await api.patch<TelegramAdvertiserTask>(
          `/telegram-ad-sales/crm/tasks/${taskId}`,
          payload,
        )
      ).data,
    completeCrmTask: async (
      taskId: string,
      payload?: Record<string, unknown>,
    ) =>
      (
        await api.post<TelegramAdvertiserTask>(
          `/telegram-ad-sales/crm/tasks/${taskId}/complete`,
          payload ?? {},
        )
      ).data,
    getCrmWorkspaceSettings: async () =>
      (
        await api.get<TelegramAdCrmWorkspaceSettings>(
          "/telegram-ad-sales/crm/settings/workspace",
        )
      ).data,
    updateCrmWorkspaceSettings: async (payload: Record<string, unknown>) =>
      (
        await api.put<TelegramAdCrmWorkspaceSettings>(
          "/telegram-ad-sales/crm/settings/workspace",
          payload,
        )
      ).data,
    getCrmMemberSettings: async () =>
      (
        await api.get<TelegramAdCrmMemberSettings>(
          "/telegram-ad-sales/crm/settings/member",
        )
      ).data,
    updateCrmMemberSettings: async (payload: Record<string, unknown>) =>
      (
        await api.put<TelegramAdCrmMemberSettings>(
          "/telegram-ad-sales/crm/settings/member",
          payload,
        )
      ).data,
  };
}
