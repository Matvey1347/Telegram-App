import type {
  CrmCopilotContextView,
  CrmCopilotDraft,
  CrmCopilotDraftPatch,
  CrmCopilotDrafts,
  CrmCopilotGenerateInput,
  CrmCopilotSuggestInput,
  CrmCopilotProofreadInput,
  CrmCopilotProofreadResult,
} from "@telegram-system/shared";
import { silentFeedbackConfig } from "@/lib/http/api-client";
import { api } from "@/lib/api";
const path = (id: string) =>
  `/telegram-crm/conversations/${encodeURIComponent(id)}/copilot`;
export const crmCopilotApi = {
  list: async (id: string, signal?: AbortSignal) =>
    (await api.get<CrmCopilotDrafts>(path(id), { signal })).data,
  context: async (
    id: string,
    productIds: string[],
    includeNotes: boolean,
    signal?: AbortSignal,
  ) =>
    (
      await api.get<CrmCopilotContextView>(`${path(id)}/context`, {
        params: { productIds: productIds.join(","), includeNotes },
        signal,
      })
    ).data,
  generate: async (
    id: string,
    body: CrmCopilotGenerateInput,
    signal?: AbortSignal,
  ) =>
    (await api.post<CrmCopilotDraft>(`${path(id)}/generate`, body, { signal }))
      .data,
  suggest: async (id: string, body: CrmCopilotSuggestInput, signal?: AbortSignal) =>
    (await api.post<CrmCopilotDraft>(`${path(id)}/suggest`, body, { signal, feedback: { mode: "managed" } } as Parameters<typeof api.post>[2])).data,
  proofread: async (id: string, body: CrmCopilotProofreadInput) =>
    (await api.post<CrmCopilotProofreadResult>(`${path(id)}/proofread`, body, silentFeedbackConfig)).data,
  update: async (id: string, draftId: string, body: CrmCopilotDraftPatch) =>
    (
      await api.patch<CrmCopilotDraft>(
        `${path(id)}/drafts/${encodeURIComponent(draftId)}`,
        body,
        silentFeedbackConfig,
      )
    ).data,
};
