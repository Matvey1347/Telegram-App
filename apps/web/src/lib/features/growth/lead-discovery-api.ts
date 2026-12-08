import type {
  LeadAccountView,
  LeadAvailableChannel,
  LeadDiscoveryConfig,
  LeadPage,
  LeadSourceView,
  LeadSourceInput,
  LeadSourcePatch,
  LeadSourceImportPreview,
  LeadSourceImportResult,
  LeadSourceListFilter,
  LeadFeedFilter,
  LeadObservationView,
  LeadCandidateView,
  LeadCandidateListFilter,
  LeadCandidateReviewInput,
  LeadContact,
  LeadMaterialInput,
  LeadScanResult,
  LeadIngestResult,
  LeadAnalysisResult,
  LeadExport,
  LeadHistoryJob,
  LeadHistoryCommandInput,
  LeadHistoryCommandReceipt,
  LeadPipelineProgress,
  LeadRefreshCommand,
  LeadRefreshOperation,
} from "@telegram-system/shared";
export type { LeadHistoryJob } from "@telegram-system/shared";
import { api } from "@/lib/api";
import {
  silentFeedbackConfig,
  type ApiRequestScope,
  type ScopeBoundRequestConfig,
} from "@/lib/http/api-client";
const base = "/telegram-crm/lead-discovery";
const id = (value: string) => encodeURIComponent(value);
const scopedRead = (scope: ApiRequestScope, signal?: AbortSignal): ScopeBoundRequestConfig => ({
  expectedScope: scope, signal, headers: { "X-Bypass-Response-Cache": "1" },
});
const scopedWrite = (scope: ApiRequestScope): ScopeBoundRequestConfig => ({
  ...silentFeedbackConfig, expectedScope: scope,
});
export const leadDiscoveryApi = {
  config: async () =>
    (await api.get<LeadDiscoveryConfig>(`${base}/config`)).data,
  configForScope: async (scope: ApiRequestScope, signal?: AbortSignal) =>
    (await api.get<LeadDiscoveryConfig>(`${base}/config`, scopedRead(scope, signal))).data,
  accounts: async () =>
    (await api.get<LeadAccountView[]>(`${base}/accounts`)).data,
  channels: async (account: string, cursor?: string, signal?: AbortSignal) =>
    (
      await api.get<LeadPage<LeadAvailableChannel>>(
        `${base}/accounts/${id(account)}/channels`,
        { params: { cursor, limit: 50 }, signal },
      )
    ).data,
  sources: async (params: LeadSourceListFilter, signal?: AbortSignal) =>
    (
      await api.get<LeadPage<LeadSourceView>>(`${base}/sources`, {
        params,
        signal,
      })
    ).data,
  addSource: async (body: LeadSourceInput) =>
    (await api.post<LeadSourceView>(`${base}/sources`, body)).data,
  updateSource: async (source: string, body: LeadSourcePatch) =>
    (await api.patch<LeadSourceView>(`${base}/sources/${id(source)}`, body))
      .data,
  preview: async (body: { text: string; format: "TEXT" | "CSV" }) =>
    (
      await api.post<LeadSourceImportPreview>(
        `${base}/sources/import/preview`,
        body,
      )
    ).data,
  importSources: async (items: LeadSourceInput[]) =>
    (
      await api.post<LeadSourceImportResult>(`${base}/sources/import`, {
        items,
      })
    ).data,
  validate: async (source: string) =>
    (await api.post<LeadSourceView>(`${base}/sources/${id(source)}/validate`))
      .data,
  admitRefresh: async (scope: ApiRequestScope, input: LeadRefreshCommand) =>
    (await api.post<LeadRefreshOperation>(`${base}/refresh-operations`, input, scopedWrite(scope))).data,
  listRefresh: async (scope: ApiRequestScope, signal?: AbortSignal) =>
    (await api.get<LeadRefreshOperation[]>(`${base}/refresh-operations`, scopedRead(scope, signal))).data,
  detailRefresh: async (scope: ApiRequestScope, operationId: string, signal?: AbortSignal) =>
    (await api.get<LeadRefreshOperation>(`${base}/refresh-operations/${id(operationId)}`, scopedRead(scope, signal))).data,
  cancelRefresh: async (scope: ApiRequestScope, operationId: string) =>
    (await api.post<LeadRefreshOperation>(`${base}/refresh-operations/${id(operationId)}/cancel`, {}, scopedWrite(scope))).data,
  scan: async (source: string, beforeId?: number) =>
    (
      await api.post<LeadScanResult>(`${base}/sources/${id(source)}/scan`, {
        limit: 50,
        beforeId,
      })
    ).data,
  historyJob: async (scope: ApiRequestScope, source: string, signal?: AbortSignal) =>
    (
      await api.get<LeadHistoryJob | null>(
        `${base}/sources/${id(source)}/autopilot`,
        scopedRead(scope, signal),
      )
    ).data,
  pipelineProgress: async (scope: ApiRequestScope, source: string, signal?: AbortSignal) =>
    (
      await api.get<LeadPipelineProgress>(
        `${base}/sources/${id(source)}/autopilot/progress`,
        scopedRead(scope, signal),
      )
    ).data,
  admitHistoryCommand: async (
    scope: ApiRequestScope,
    source: string,
    input: LeadHistoryCommandInput,
  ) =>
    (
      await api.post<LeadHistoryCommandReceipt>(
        `${base}/sources/${id(source)}/autopilot/commands`,
        input,
        scopedWrite(scope),
      )
    ).data,
  historyCommands: async (scope: ApiRequestScope, source: string, signal?: AbortSignal) =>
    (
      await api.get<LeadHistoryCommandReceipt[]>(
        `${base}/sources/${id(source)}/autopilot/commands`,
        scopedRead(scope, signal),
      )
    ).data,
  historyCommandReceipt: async (scope: ApiRequestScope, source: string, clientCommandId: string, signal?: AbortSignal) =>
    (
      await api.get<LeadHistoryCommandReceipt>(
        `${base}/sources/${id(source)}/autopilot/commands/${id(clientCommandId)}`,
        scopedRead(scope, signal),
      )
    ).data,
  recover: async (source: string) =>
    (await api.post<LeadIngestResult>(`${base}/sources/${id(source)}/recover`))
      .data,
  materials: async (source: string, items: LeadMaterialInput[]) =>
    (
      await api.post<LeadIngestResult>(
        `${base}/sources/${id(source)}/materials`,
        { items },
      )
    ).data,
  feed: async (params: LeadFeedFilter, signal?: AbortSignal) =>
    (
      await api.get<LeadPage<LeadObservationView>>(`${base}/feed`, {
        params,
        signal,
      })
    ).data,
  analyze: async (observationIds: string[]) =>
    (
      await api.post<LeadAnalysisResult>(
        `${base}/analyze`,
        { observationIds },
        {
          feedback: { mode: "managed" },
        } as Parameters<typeof api.post>[2],
      )
    ).data,
  reviewObservation: async (
    observation: string,
    reviewStatus: "APPROVED" | "REJECTED",
  ) =>
    (
      await api.patch<LeadObservationView>(
        `${base}/observations/${id(observation)}/review`,
        { reviewStatus },
      )
    ).data,
  createCandidate: async (
    observation: string,
    body: { title: string; contacts: LeadContact[] },
  ) =>
    (
      await api.post<LeadCandidateView>(
        `${base}/observations/${id(observation)}/candidate`,
        body,
      )
    ).data,
  candidates: async (params: LeadCandidateListFilter, signal?: AbortSignal) =>
    (
      await api.get<LeadPage<LeadCandidateView>>(`${base}/candidates`, {
        params,
        signal,
      })
    ).data,
  candidate: async (candidate: string, signal?: AbortSignal) =>
    (
      await api.get<LeadCandidateView>(`${base}/candidates/${id(candidate)}`, {
        signal,
      })
    ).data,
  reviewCandidate: async (candidate: string, body: LeadCandidateReviewInput) =>
    (
      await api.patch<LeadCandidateView>(
        `${base}/candidates/${id(candidate)}/review`,
        body,
      )
    ).data,
  reviewCandidates: async (ids: string[], action: "APPROVE" | "REJECT") =>
    (
      await api.post<{ items: LeadCandidateView[] }>(
        `${base}/candidates/review`,
        { ids, action },
      )
    ).data,
  exportSources: async (format: "csv" | "xlsx") =>
    (
      await api.get<LeadExport>(`${base}/sources/export`, {
        params: { format },
      })
    ).data,
};
