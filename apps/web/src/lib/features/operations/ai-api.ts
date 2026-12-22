import type {
  AiApiKeyKind,
  AiConfiguration,
  AiProviderConnections,
  AiSubscriptionLogin,
  AiSubscriptionSettings,
  AiUsageDashboard,
  AiUsageFilter,
  AiWorkspaceConfigurationPatch,
} from "@telegram-system/shared";
import { api } from "@/lib/api";
import { silentFeedbackConfig } from "@/lib/http/api-client";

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

// Another tab can switch the stored workspace, so the limit names its own.
const inWorkspace = (workspaceId: string) => ({ "X-Workspace-Id": workspaceId });

export const aiApi = {
  configuration: async (workspaceId: string) =>
    (
      await api.get<AiConfiguration>("/operations/ai/config", {
        headers: inWorkspace(workspaceId),
      })
    ).data,
  updateWorkspace: async (
    workspaceId: string,
    body: AiWorkspaceConfigurationPatch,
  ) =>
    (
      await api.patch<AiConfiguration>("/operations/ai/config", body, {
        ...silentFeedbackConfig,
        headers: inWorkspace(workspaceId),
      })
    ).data,
  usage: async (params: AiUsageFilter) =>
    (await api.get<AiUsageDashboard>("/operations/ai/usage", { params })).data,
};
