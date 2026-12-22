import type {
  AiApiKeyKind,
  AiCategory,
  AiCategoryConfigurationPatch,
  AiConfiguration,
  AiOperationsPage,
  AiOperationsFilter,
  AiOperationView,
  AiProviderConnections,
  AiReconciliationInput,
  AiSubscriptionLogin,
  AiSubscriptionSettings,
  AiUsageDashboard,
  AiUsageFilter,
  AiWorkspaceConfigurationPatch,
} from "@telegram-system/shared";
import { api } from "@/lib/api";
import { silentFeedbackConfig } from "@/lib/http/api-client";

export interface ContentAgentPlan {
  telegramChannelId: string;
  bestHoursUtc: number[];
  preferMedia: boolean;
  retentionAlert: boolean;
}
export interface ContentDraftCheckView {
  ok: boolean;
  issues: { code: string; severity: "error" | "warning"; message: string }[];
}

const contentAgentUrl = "/operations/ai/agents/content";
export const contentAgentApi = {
  advise: async (telegramChannelId: string) =>
    (
      await api.post<{ plan: ContentAgentPlan }>(`${contentAgentUrl}/advise`, {
        telegramChannelId,
      })
    ).data,
  checkDraft: async (body: {
    telegramChannelId: string;
    text: string;
    hasMedia: boolean;
  }) =>
    (
      await api.post<{ check: ContentDraftCheckView }>(
        `${contentAgentUrl}/check-draft`,
        body,
      )
    ).data,
};

/** The screen's own workspace: the one selected in the browser may change while a request waits,
 * and the answer goes to a cache kept per workspace. */
const inWorkspace = (workspaceId: string) => ({
  ...silentFeedbackConfig,
  headers: { "X-Workspace-Id": workspaceId },
});
const connectionsUrl = "/operations/ai/connections";
export const aiConnectionsApi = {
  list: async (workspaceId: string) =>
    (await api.get<AiProviderConnections>(connectionsUrl, inWorkspace(workspaceId))).data,
  saveKey: async (workspaceId: string, kind: AiApiKeyKind, apiKey: string) =>
    (
      await api.put<AiProviderConnections>(`${connectionsUrl}/${kind}/key`, { apiKey }, inWorkspace(workspaceId))
    ).data,
  setEnabled: async (workspaceId: string, kind: AiApiKeyKind, enabled: boolean) =>
    (
      await api.patch<AiProviderConnections>(`${connectionsUrl}/${kind}`, { enabled }, inWorkspace(workspaceId))
    ).data,
  remove: async (workspaceId: string, kind: AiApiKeyKind) =>
    (await api.delete<AiProviderConnections>(`${connectionsUrl}/${kind}`, inWorkspace(workspaceId))).data,
};

const subscriptionUrl = "/operations/ai/subscription";
export const aiSubscriptionApi = {
  update: async (workspaceId: string, settings: AiSubscriptionSettings) =>
    (await api.patch<AiProviderConnections>(subscriptionUrl, settings, inWorkspace(workspaceId))).data,
  remove: async (workspaceId: string) =>
    (await api.delete<AiProviderConnections>(subscriptionUrl, inWorkspace(workspaceId))).data,
  loginStatus: async (workspaceId: string) =>
    (await api.get<AiSubscriptionLogin>(`${subscriptionUrl}/login`, inWorkspace(workspaceId))).data,
  startLogin: async (workspaceId: string) =>
    (await api.post<AiSubscriptionLogin>(`${subscriptionUrl}/login`, undefined, inWorkspace(workspaceId))).data,
  cancelLogin: async (workspaceId: string) =>
    (await api.delete<AiSubscriptionLogin>(`${subscriptionUrl}/login`, inWorkspace(workspaceId))).data,
};

export const aiApi = {
  configuration: async () =>
    (await api.get<AiConfiguration>("/operations/ai/config")).data,
  updateWorkspace: async (body: AiWorkspaceConfigurationPatch) =>
    (await api.patch<AiConfiguration>("/operations/ai/config", body)).data,
  updateCategory: async (
    category: AiCategory,
    body: AiCategoryConfigurationPatch,
  ) =>
    (
      await api.patch<AiConfiguration>(
        `/operations/ai/categories/${category}`,
        body,
      )
    ).data,
  usage: async (params: AiUsageFilter) =>
    (await api.get<AiUsageDashboard>("/operations/ai/usage", { params })).data,
  operations: async (
    params: AiOperationsFilter & { cursor?: string; limit?: number },
  ) =>
    (await api.get<AiOperationsPage>("/operations/ai/operations", { params }))
      .data,
  reconcile: async (id: string, body: AiReconciliationInput) =>
    (
      await api.post<AiOperationView>(
        `/operations/ai/operations/${encodeURIComponent(id)}/reconcile`,
        body,
      )
    ).data,
};
