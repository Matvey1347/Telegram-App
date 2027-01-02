import type { CrmChatPresenceSnapshot, CrmBoardStatus, CrmInboxConversationsPage, CrmInboxFilter, CrmInboxFacets, CrmInboxFoldersResult, CrmTagSummary, CrmConversationState } from "@telegram-system/shared";
import { api } from "@/lib/api";

export type CrmInboxConversationParams = {
  filter: CrmInboxFilter;
  clientStatus?: CrmBoardStatus;
  tagId?: string;
  presentation?: "crm";
  search?: string;
  folderId?: string;
  limit?: number;
};

export async function listCrmInboxFolders(signal?: AbortSignal) {
  return (await api.get<CrmInboxFoldersResult>("/telegram-crm/inbox/folders", { signal })).data;
}

export async function listCrmInboxConversations(
  params: CrmInboxConversationParams,
  cursor: string | null,
  signal?: AbortSignal,
) {
  return (await api.get<CrmInboxConversationsPage>("/telegram-crm/inbox/conversations", {
    params: { ...params, presentation: params.presentation ?? "crm", cursor: cursor || undefined }, signal,
  })).data;
}

export async function setCrmUnreadIgnored(id: string, ignored: boolean) {
  return (await api.post<{ id: string; ignoreInUnread: boolean }>(`/telegram-crm/inbox/conversations/${encodeURIComponent(id)}/unread-ignore`, { ignored }, { feedback: { mode: "managed" } } as Parameters<typeof api.post>[2])).data;
}

export async function getCrmInboxFacets(signal?: AbortSignal) {
  return (await api.get<CrmInboxFacets>("/telegram-crm/inbox/facets", { signal })).data;
}

export async function getCrmChatNotifications(id: string, signal?: AbortSignal) {
  return (await api.get<{ muteUntil: number | null }>(`/telegram-crm/conversations/${encodeURIComponent(id)}/notifications`, { signal })).data;
}

export async function setCrmChatNotifications(id: string, muteSeconds: number) {
  return (await api.post<{ muteUntil: number | null }>(`/telegram-crm/conversations/${encodeURIComponent(id)}/notifications`, { muteSeconds })).data;
}


export async function getCrmChatPresence(id: string, signal?: AbortSignal) {
  return (await api.get<CrmChatPresenceSnapshot>(
    `/telegram-crm/conversations/${encodeURIComponent(id)}/presence`, { signal }
  )).data;
}


export async function setCrmConversationArchive(id: string, archived: boolean) {
  return (await api.post<{ state: CrmConversationState }>(`/telegram-crm/inbox/conversations/${encodeURIComponent(id)}/archive`, { archived }, silentMutation)).data;
}

export async function setCrmConversationTags(id: string, tagIds: string[], audienceSelectionChanged?: boolean) {
  return (await api.post<CrmTagSummary[]>(`/telegram-crm/inbox/conversations/${encodeURIComponent(id)}/tags`, { tagIds, audienceSelectionChanged }, silentMutation)).data;
}

export async function addCrmConversationTags(id: string, tagIds: string[]) {
  return (await api.post<CrmTagSummary[]>(`/telegram-crm/inbox/conversations/${encodeURIComponent(id)}/tags/add`, { tagIds }, silentMutation)).data;
}

const silentMutation = { feedback: { mode: "managed" } } as Parameters<typeof api.post>[2];
