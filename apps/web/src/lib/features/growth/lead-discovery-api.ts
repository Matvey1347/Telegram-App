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
} from "@telegram-system/shared";
export type { LeadHistoryJob } from "@telegram-system/shared";
import { api, streamProgressAction } from "@/lib/api";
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
type RefreshProgress = { source: LeadSourceView; status: "updated" | "failed" | "skipped"; scanned: number; truncated: boolean };
function isRouteNotFound(error: unknown) {
  return Boolean(error && typeof error === "object" && "response" in error && (error as { response?: { status?: number } }).response?.status === 404);
}
async function refreshSourcesWithIndividualScans(
  onProgress: (item: RefreshProgress, current: number, total: number) => void,
  sourceId?: string,
) {
  const sources: LeadSourceView[] = [];
  if (sourceId) {
    const page = await leadDiscoveryApi.sources({ limit: 100 });
    const item = page.items.find((entry) => entry.id === sourceId);
    if (!item) throw new Error("LEAD_SOURCE_NOT_FOUND");
    sources.push(item);
  } else {
    let cursor: string | undefined;
    const seen = new Set<string>();
    do {
      const page = await leadDiscoveryApi.sources({ limit: 100, cursor });
      sources.push(...page.items);
      if (!page.hasMore) break;
      if (!page.nextCursor || seen.has(page.nextCursor)) throw new Error("Invalid source cursor");
      seen.add(page.nextCursor);
      cursor = page.nextCursor;
    } while (true);
  }
  let updated = 0, failed = 0, skipped = 0;
  for (const item of sources) {
    let status: RefreshProgress["status"] = "updated";
    let scanned = 0, truncated = false;
    if (!item.accountId || !item.channelId || item.monitoringState === "DISABLED") {
      status = "skipped"; skipped++;
    } else {
      try {
        let beforeId: number | undefined;
        for (let page = 0; page < 10; page++) {
          const result = await leadDiscoveryApi.scan(item.id, beforeId);
          scanned += result.received;
          if (!result.hasMore) break;
          if (!result.nextBeforeId || result.nextBeforeId === beforeId) throw new Error("Invalid history cursor");
          beforeId = result.nextBeforeId;
          truncated = page === 9;
        }
        updated++;
      } catch { status = "failed"; failed++; }
    }
    const fresh = status === "updated" ? await leadDiscoveryApi.sources({ limit: 100 }).then((page) => page.items.find((entry) => entry.id === item.id) ?? item) : item;
    onProgress({ source: fresh, status, scanned, truncated }, updated + failed + skipped, sources.length);
  }
  return { updated, failed, skipped };
}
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
  refreshSources: async (onProgress: (item: { source: LeadSourceView; status: "updated" | "failed" | "skipped"; scanned: number; truncated: boolean }, current: number, total: number) => void, source?: string) => {
    try {
      return await streamProgressAction<{ updated: number; failed: number; skipped: number }, { source: LeadSourceView; status: "updated" | "failed" | "skipped"; scanned: number; truncated: boolean }>(`${base}/sources/${source ? `${id(source)}/` : ""}refresh-stream`, {}, onProgress);
    } catch (error) {
      // Older CRM runtime owners do not expose the bulk SSE route yet. Reuse
      // the existing source list and single-source scan APIs for local dev.
      if (!isRouteNotFound(error)) throw error;
      return refreshSourcesWithIndividualScans(onProgress, source);
    }
  },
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
