import type {
  AiCategory,
  AiCategoryConfigurationPatch,
  AiConfiguration,
  AiOperationsPage,
  AiOperationsFilter,
  AiOperationView,
  AiReconciliationInput,
  AiUsageDashboard,
  AiUsageFilter,
  AiWorkspaceConfigurationPatch,
} from "@telegram-system/shared";
import { api } from "@/lib/api";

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
  generateDraft: async (body: { telegramChannelId: string; topic: string }) =>
    (
      await api.post<{ draft: string; check: ContentDraftCheckView }>(
        `${contentAgentUrl}/generate-draft`,
        body,
      )
    ).data,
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
