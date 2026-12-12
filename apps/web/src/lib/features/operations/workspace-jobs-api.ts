import type { AxiosInstance, AxiosRequestConfig } from "axios";
import type { WorkspaceJob, WorkspaceJobList } from "@telegram-system/shared";

/** The shared routes of durable server jobs; sections add only admission. */
export function createWorkspaceJobsApi(
  api: AxiosInstance,
  quiet: AxiosRequestConfig,
) {
  const act = async (id: string, action: "cancel" | "retry") =>
    (await api.post<WorkspaceJob>(`/workspace-jobs/${id}/${action}`, {}, quiet))
      .data;
  return {
    active: async (signal?: AbortSignal) =>
      (
        await api.get<WorkspaceJobList>("/workspace-jobs", {
          params: { scope: "active" },
          signal,
        })
      ).data.items,
    get: async (id: string, signal?: AbortSignal) =>
      (await api.get<WorkspaceJob>(`/workspace-jobs/${id}`, { signal })).data,
    cancel: (id: string) => act(id, "cancel"),
    retry: (id: string) => act(id, "retry"),
    acknowledge: async (id: string) => {
      await api.post(`/workspace-jobs/${id}/acknowledge`, {}, quiet);
    },
  };
}
