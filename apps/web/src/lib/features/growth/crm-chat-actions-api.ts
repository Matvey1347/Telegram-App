import type { CrmBlockedChat, CrmChatActionRequest, CrmChatActionResult, CrmChatCapabilities, CrmDeleteConversationRequest, CrmReactionAssetsResponse } from "@telegram-system/shared";
import { apiBaseUrl, silentFeedbackConfig } from "@/lib/http/api-client";
import { api } from "@/lib/api";
import { embeddedSessionHeaders } from "@/lib/features/identity/auth";

const path = (id: string) => `/telegram-crm/conversations/${encodeURIComponent(id)}`;
export const crmChatActionsApi = {
  reactionAssets: async (id: string, messageIds: string[], documentIds: string[], signal?: AbortSignal) => (await api.post<CrmReactionAssetsResponse>(`${path(id)}/reaction-assets`, { messageIds, documentIds }, { ...silentFeedbackConfig, signal })).data,
  capabilities: async (id: string, signal?: AbortSignal) => (await api.get<CrmChatCapabilities>(`${path(id)}/chat-capabilities`, { signal })).data,
  execute: async (id: string, body: CrmChatActionRequest) => (await api.post<CrmChatActionResult>(`${path(id)}/message-actions`, body, silentFeedbackConfig)).data,
  check: async (id: string, operationId: string) => (await api.get<CrmChatActionResult>(`${path(id)}/message-actions/${encodeURIComponent(operationId)}`)).data,
  /** Local to the CRM. Never the former `delete-history`: an older API erased Telegram history there. */
  deleteHistory: async (id: string, body: CrmDeleteConversationRequest) => (await api.post<CrmChatActionResult>(`${path(id)}/remove`, body, silentFeedbackConfig)).data,
  blockedChats: async (signal?: AbortSignal) => (await api.get<CrmBlockedChat[]>("/telegram-crm/blocked-chats", { signal })).data,
  allowBlockedChat: async (id: string) => (await api.post<{ id: string }>(`/telegram-crm/blocked-chats/${encodeURIComponent(id)}/allow`)).data,
  upload: async (id: string, body: FormData, signal?: AbortSignal) => (await api.post<CrmChatActionResult>(`${path(id)}/media`, body, { ...silentFeedbackConfig, signal })).data,
  openVideo: async (id: string, messageId: string, signal: AbortSignal) => {
    const url = `${path(id)}/messages/${encodeURIComponent(messageId)}/video`;
    await api.post(`${url}/ticket`, undefined, { ...silentFeedbackConfig, signal, headers: embeddedSessionHeaders() });
    const stream = `${apiBaseUrl}${url}/stream`;
    return { url: stream, downloadUrl: `${stream}?download=1` };
  },
  download: async (id: string, messageId: string, signal?: AbortSignal) => (await api.get<Blob>(`${path(id)}/messages/${encodeURIComponent(messageId)}/media`, { responseType: "blob", signal })).data,
};
export const chatOperationId = () => `${new Date().toISOString().slice(0, 10)}:${crypto.randomUUID()}`;

/** Only a definitive HTTP rejection proves no operation was admitted. */
export function chatRequestFailure(error: unknown): { status: "FAILED" | "UNKNOWN"; errorCode: string } {
  const response = (error as { response?: { status?: number; data?: { message?: unknown; errorCode?: unknown } } } | null)?.response;
  const code = String(response?.data?.errorCode ?? response?.data?.message ?? `HTTP_${response?.status ?? "RESULT_UNKNOWN"}`).slice(0, 160);
  const definitive = response?.status && response.status >= 400 && response.status < 500 && !/UNKNOWN|PENDING|IN_PROGRESS/i.test(code);
  return { status: definitive ? "FAILED" : "UNKNOWN", errorCode: code };
}
