import type {
  CrmCopilotSendApproval,
  CrmAccountCapabilities,
  CrmAnalyticsSummary,
  CrmAccountSyncState,
  CrmChatContactContext,
  CrmContact,
  CrmContactDetail,
  CrmContactMergeResult,
  CrmContactsListResult,
  CrmContactExport,
  CrmContactSegment,
  CrmContactStage,
  CrmBoardManualStatus,
  CrmTagSummary,
  CrmConversationListItem,
  CrmConversationReadResult,
  CrmConversationsListResult,
  CrmFollowUpView,
  CrmHistoryImportResult,
  CrmInboxListResult,
  CrmInboxPromotionResult,
  CrmInboxPromotionStage,
  CrmInboxStateResult,
  CrmInitialSyncResult,
  CrmScheduleSyncCommand,
  CrmScheduleSyncOperation,
  CrmScheduleSyncTargetPage,
  CrmManualMessageResult,
  CrmMessagesCursorPage,
  CrmPeer,
  CrmReplyAlertMuteInput,
  CrmReplyAlertMuteResult,
  CrmRealtimeEvent,
  CrmUnreadSummary,
  CrmUnansweredRecipientsPage,
  CrmWorkspaceSettings,
} from "@telegram-system/shared";
import {
  silentFeedbackConfig,
  type ApiRequestScope,
  type ScopeBoundRequestConfig,
} from "@/lib/http/api-client";
import { api } from "@/lib/api";

const scheduleSyncRead = (
  scope: ApiRequestScope,
  signal?: AbortSignal,
): ScopeBoundRequestConfig => ({
  expectedScope: scope,
  signal,
  headers: { "X-Bypass-Response-Cache": "1" },
});
const scheduleSyncWrite = (
  scope: ApiRequestScope,
): ScopeBoundRequestConfig => ({
  ...silentFeedbackConfig,
  expectedScope: scope,
});

export type CrmContactsParams = {
  page?: number;
  pageSize?: number;
  search?: string;
  stage?: CrmContactStage;
  ownerMemberId?: string;
  followUpView?: CrmFollowUpView;
  dueFrom?: string;
  dueTo?: string;
  archived?: boolean;
  tagIds?: string[];
  segment?: CrmContactSegment;
};

export type CrmInboxParams = {
  page?: number;
  pageSize?: number;
  state?: "ACTIVE" | "IGNORED" | "ARCHIVED";
};

export type CrmConversationsParams = {
  page?: number;
  pageSize?: number;
  contactId?: string;
  accountId?: string;
  telegramCrmPeerId?: string;
  state?: "ACTIVE" | "IGNORED" | "ARCHIVED";
};

export type CreateCrmContactPayload = Pick<CrmContact, "displayName"> &
  Partial<
    Pick<
      CrmContact,
      | "companyName"
      | "telegramUsername"
      | "phone"
      | "email"
      | "website"
      | "description"
      | "source"
      | "stage"
      | "ownerMemberId"
      | "avatarIconId"
      | "nextContactAt"
    >
  >;

export type UpdateCrmContactPayload = Partial<
  Omit<CreateCrmContactPayload, "displayName"> & {
    displayName: string;
    manualSalesStatus: CrmBoardManualStatus | null;
  }
>;

export type CreateCrmConversationPayload = {
  telegramCrmPeerId: string;
  contactId?: string | null;
  accountId?: string;
  telegramDialogId: string;
};

export const telegramCrmApi = {
  getAnalytics: async (signal?: AbortSignal) =>
    (await api.get<CrmAnalyticsSummary>("/telegram-crm/analytics", { signal }))
      .data,
  listContacts: async (params: CrmContactsParams, signal?: AbortSignal) =>
    (
      await api.get<CrmContactsListResult>("/telegram-crm/contacts", {
        params,
        // Nest's query DTO expects `tagIds=value`; Axios otherwise emits
        // `tagIds[]=value`, which validation correctly rejects as unknown.
        paramsSerializer: { indexes: null },
        signal,
      })
    ).data,
  exportContacts: async (segment: CrmContactSegment = "ALL") =>
    (
      await api.get<CrmContactExport[]>("/telegram-crm/contact-export", {
        // `ALL` is the endpoint default. Omitting it avoids serializing a
        // meaningless filter and keeps this request compatible with the DTO.
        params: segment === "ALL" ? undefined : { segment },
      })
    ).data,
  exportWorkspace: async (signal?: AbortSignal) =>
    (
      await api.get<string>(
        "/telegram-crm/workspace-export",
        { responseType: "text", signal },
      )
    ).data,
  listTags: async (signal?: AbortSignal) =>
    (await api.get<CrmTagSummary[]>("/telegram-crm/tags", { signal })).data,
  createTag: async (payload: { name: string; color?: string | null; emoji?: string | null }) =>
    (await api.post<CrmTagSummary>("/telegram-crm/tags", payload)).data,
  updateTag: async (id: string, payload: { name: string; color?: string | null; emoji?: string | null }) =>
    (await api.patch<CrmTagSummary>(`/telegram-crm/tags/${id}`, payload)).data,
  deleteTag: async (id: string) => {
    await api.delete(`/telegram-crm/tags/${encodeURIComponent(id)}`);
  },
  getContact: async (contactId: string, signal?: AbortSignal) =>
    (
      await api.get<CrmContactDetail>(`/telegram-crm/contacts/${contactId}`, {
        signal,
      })
    ).data,
  getChatContext: async (contactId: string, signal?: AbortSignal) =>
    (
      await api.get<CrmChatContactContext>(
        `/telegram-crm/contacts/${contactId}/chat-context`,
        { signal },
      )
    ).data,
  createContact: async (payload: CreateCrmContactPayload) =>
    (await api.post<CrmContact>("/telegram-crm/contacts", payload)).data,
  updateContact: async (contactId: string, payload: UpdateCrmContactPayload) =>
    (
      await api.patch<CrmContact>(
        `/telegram-crm/contacts/${contactId}`,
        payload,
      )
    ).data,
  setContactTags: async (contactId: string, tagIds: string[]) =>
    (
      await api.patch<CrmTagSummary[]>(
        `/telegram-crm/contacts/${contactId}/tags`,
        { tagIds },
      )
    ).data,
  setReplyAlertMuted: async (
    contactId: string,
    payload: CrmReplyAlertMuteInput,
  ) =>
    (
      await api.patch<CrmReplyAlertMuteResult>(
        `/telegram-crm/contacts/${contactId}/reply-alert`,
        payload,
      )
    ).data,
  archiveContact: async (contactId: string) =>
    (await api.post<CrmContact>(`/telegram-crm/contacts/${contactId}/archive`))
      .data,
  restoreContact: async (contactId: string) =>
    (await api.post<CrmContact>(`/telegram-crm/contacts/${contactId}/restore`))
      .data,
  listInbox: async (params: CrmInboxParams, signal?: AbortSignal) =>
    (
      await api.get<CrmInboxListResult>("/telegram-crm/inbox", {
        params,
        signal,
      })
    ).data,
  promoteInboxPeer: async (peerId: string, stage: CrmInboxPromotionStage) =>
    (
      await api.post<CrmInboxPromotionResult>(
        `/telegram-crm/inbox/${peerId}/promote`,
        { stage },
      )
    ).data,
  setInboxPeerState: async (
    peerId: string,
    state: "ACTIVE" | "IGNORED" | "ARCHIVED",
  ) =>
    (
      await api.post<CrmInboxStateResult>(
        `/telegram-crm/inbox/${peerId}/state`,
        { state },
      )
    ).data,
  mergeContacts: async (targetId: string, sourceContactId: string) =>
    (
      await api.post<CrmContactMergeResult>(
        `/telegram-crm/contacts/${targetId}/merge`,
        { sourceContactId },
      )
    ).data,
  upsertPeer: async (payload: {
    telegramUserId: string;
    username?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    photoUrl?: string | null;
    contactId?: string | null;
  }) => (await api.post<CrmPeer>("/telegram-crm/peers", payload)).data,
  listConversations: async (
    params: CrmConversationsParams,
    signal?: AbortSignal,
  ) =>
    (
      await api.get<CrmConversationsListResult>("/telegram-crm/conversations", {
        params,
        signal,
      })
    ).data,
  getConversation: async (conversationId: string, signal?: AbortSignal) =>
    (
      await api.get<CrmConversationListItem>(
        `/telegram-crm/conversations/${conversationId}`,
        { signal },
      )
    ).data,
  createConversation: async (payload: CreateCrmConversationPayload) =>
    (
      await api.post<CrmConversationListItem>(
        "/telegram-crm/conversations",
        payload,
      )
    ).data,
  attachConversation: async (
    contactId: string,
    payload: { accountId: string; reference: string },
  ) =>
    (
      await api.post<CrmConversationListItem>(
        `/telegram-crm/contacts/${contactId}/conversations/attach`,
        payload,
      )
    ).data,
  syncTelegramContact: async (contactId: string, reference: string) =>
    (
      await api.post<CrmConversationListItem>(
        `/telegram-crm/contacts/${contactId}/sync-telegram`,
        { reference },
      )
    ).data,
  listMessages: async (
    conversationId: string,
    cursor: string | null,
    pageSize = 50,
    signal?: AbortSignal,
  ) =>
    (
      await api.get<CrmMessagesCursorPage>(
        `/telegram-crm/conversations/${conversationId}/messages`,
        { params: { cursor: cursor || undefined, pageSize }, signal },
      )
    ).data,
  listUnansweredRecipients: async (workspaceId: string, cursor?: string) =>
    (await api.get<CrmUnansweredRecipientsPage>("/telegram-crm/follow-up/unanswered", { params: { workspaceId, cursor } })).data,
  sendManualMessage: async (
    conversationId: string,
    payload: { text: string; clientIdempotencyKey: string; replyToMessageId?: string; followUpWaterline?: string } & Partial<CrmCopilotSendApproval>,
  ) =>
    (
      await api.post<CrmManualMessageResult>(
        `/telegram-crm/conversations/${conversationId}/messages`,
        payload,
      )
    ).data,
  getManualSendReceipt: async (conversationId: string, clientIdempotencyKey: string) =>
    (await api.get<CrmManualMessageResult | null>(`/telegram-crm/conversations/${conversationId}/manual-send-receipt`, { params: { clientIdempotencyKey } })).data,
  markConversationRead: async (conversationId: string, maxTelegramMessageId?: number, signal?: AbortSignal) =>
    (
      await api.post<CrmConversationReadResult>(
        `/telegram-crm/conversations/${conversationId}/read`,
        maxTelegramMessageId === undefined ? undefined : { maxTelegramMessageId },
        { ...silentFeedbackConfig, signal },
      )
    ).data,
  importHistory: async (
    conversationId: string,
    payload: { beforeTelegramMessageId?: number; limit?: number; recent?: boolean },
    signal?: AbortSignal,
  ) =>
    (
      await api.post<CrmHistoryImportResult>(
        `/telegram-crm/conversations/${conversationId}/history`,
        payload,
        { ...silentFeedbackConfig, signal },
      )
    ).data,
  getUnread: async (signal?: AbortSignal) =>
    (await api.get<CrmUnreadSummary>("/telegram-crm/unread", { signal })).data,
  getSettings: async (signal?: AbortSignal) =>
    (await api.get<CrmWorkspaceSettings>("/telegram-crm/settings", { signal }))
      .data,
  updateSettings: async (payload: {
    defaultCrmSenderAccountId?: string | null;
    importTagIds?: string[];
    purchaseTagId?: string | null;
  }) =>
    (await api.patch<CrmWorkspaceSettings>("/telegram-crm/settings", payload))
      .data,
  getAccountCapabilities: async (accountId: string, signal?: AbortSignal) =>
    (
      await api.get<CrmAccountCapabilities>(
        `/telegram-crm/accounts/${accountId}/capabilities`,
        { signal },
      )
    ).data,
  updateAccountCapabilities: async (
    accountId: string,
    payload: Partial<Omit<CrmAccountCapabilities, "accountId">>,
    scope?: ApiRequestScope,
  ) =>
    (
      await api.patch<CrmAccountCapabilities>(
        `/telegram-crm/accounts/${accountId}/capabilities`,
        payload,
        scope ? scheduleSyncWrite(scope) : undefined,
      )
    ).data,
  getAccountSyncState: async (accountId: string, signal?: AbortSignal) =>
    (
      await api.get<CrmAccountSyncState>(
        `/telegram-crm/accounts/${accountId}/sync-state`,
        { signal },
      )
    ).data,
  admitScheduleSync: async (
    scope: ApiRequestScope,
    input: CrmScheduleSyncCommand,
  ) =>
    (
      await api.post<CrmScheduleSyncOperation>(
        "/telegram-crm/schedule-sync-operations",
        input,
        scheduleSyncWrite(scope),
      )
    ).data,
  listScheduleSync: async (scope: ApiRequestScope, signal?: AbortSignal) =>
    (
      await api.get<CrmScheduleSyncOperation[]>(
        "/telegram-crm/schedule-sync-operations",
        scheduleSyncRead(scope, signal),
      )
    ).data,
  detailScheduleSync: async (
    scope: ApiRequestScope,
    id: string,
    signal?: AbortSignal,
  ) =>
    (
      await api.get<CrmScheduleSyncOperation>(
        `/telegram-crm/schedule-sync-operations/${encodeURIComponent(id)}`,
        scheduleSyncRead(scope, signal),
      )
    ).data,
  scheduleSyncTargets: async (
    scope: ApiRequestScope,
    id: string,
    accountId: string,
    cursor: string | null,
    signal?: AbortSignal,
  ) =>
    (
      await api.get<CrmScheduleSyncTargetPage>(
        `/telegram-crm/schedule-sync-operations/${encodeURIComponent(id)}/accounts/${encodeURIComponent(accountId)}/targets`,
        { ...scheduleSyncRead(scope, signal), params: { cursor } },
      )
    ).data,
  cancelScheduleSync: async (scope: ApiRequestScope, id: string) =>
    (
      await api.post<CrmScheduleSyncOperation>(
        `/telegram-crm/schedule-sync-operations/${encodeURIComponent(id)}/cancel`,
        {},
        scheduleSyncWrite(scope),
      )
    ).data,
  initialSync: async (accountId: string, scope?: ApiRequestScope) =>
    (
      await api.post<CrmInitialSyncResult>(
        `/telegram-crm/accounts/${accountId}/initial-sync`,
        undefined,
        {
          feedback: { mode: "managed" },
          ...(scope ? { expectedScope: scope } : {}),
        } as Parameters<typeof api.post>[2],
      )
    ).data,
};

export type CrmEventStreamOptions = {
  signal: AbortSignal;
  onEvent: (event: CrmRealtimeEvent) => void;
  onOpen?: () => void;
};

export function parseCrmEventStreamChunk(
  buffered: string,
  chunk: string,
): { events: CrmRealtimeEvent[]; remainder: string } {
  const blocks = `${buffered}${chunk}`.replace(/\r\n/g, "\n").split("\n\n");
  const remainder = blocks.pop() ?? "";
  const events: CrmRealtimeEvent[] = [];
  for (const block of blocks) {
    const data = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data) continue;
    try {
      events.push(JSON.parse(data) as CrmRealtimeEvent);
    } catch {
      // Ignore an invalid server event while keeping the stream alive.
    }
  }
  return { events, remainder };
}

export async function fetchCrmEventStream({
  signal,
  onEvent,
  onOpen,
}: CrmEventStreamOptions): Promise<void> {
  const { getAccessToken } = await import("@/lib/features/identity/auth");
  const token = getAccessToken();
  const workspaceId = window.localStorage.getItem("selected-workspace-id");
  const headers: Record<string, string> = { Accept: "text/event-stream" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (workspaceId) headers["X-Workspace-Id"] = workspaceId;
  const baseUrl = String(api.defaults.baseURL ?? "").replace(/\/$/, "");
  const response = await fetch(`${baseUrl}/telegram-crm/events/stream`, {
    headers,
    credentials: "include",
    signal,
  });
  if (!response.ok || !response.body) {
    throw new Error(`CRM realtime connection failed (${response.status}).`);
  }
  onOpen?.();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  while (!signal.aborted) {
    const { value, done } = await reader.read();
    if (done) break;
    const parsed = parseCrmEventStreamChunk(
      buffered,
      decoder.decode(value, { stream: true }),
    );
    buffered = parsed.remainder;
    parsed.events.forEach(onEvent);
  }
}
