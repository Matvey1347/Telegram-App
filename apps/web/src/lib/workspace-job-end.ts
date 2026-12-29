import { hashKey, type QueryClient } from "@tanstack/react-query";
import axios from "axios";
import {
  WORKSPACE_JOB_ACTIVE_STATUSES,
  type WorkspaceJob,
} from "@telegram-system/shared";
import { workspaceJobKeys } from "@/lib/query-keys";

const ended = (job: WorkspaceJob) =>
  !(WORKSPACE_JOB_ACTIVE_STATUSES as readonly string[]).includes(job.status);

/**
 * The job once it has finished, for a window that keeps what was typed until
 * then. It only listens to the reads of the shared job layer, so the job must
 * be tracked there. Null when the job can no longer be read or `signal` says
 * that nobody waits any more.
 */
export function workspaceJobEnd(
  client: QueryClient,
  admitted: WorkspaceJob,
  signal?: AbortSignal,
): Promise<WorkspaceJob | null> {
  const queryKey = workspaceJobKeys.detail(admitted.id);
  const known = client.getQueryData<WorkspaceJob>(queryKey) ?? admitted;
  if (ended(known)) return Promise.resolve(known);
  if (signal?.aborted) return Promise.resolve(null);
  const hash = hashKey(queryKey);
  return new Promise((resolve) => {
    const finish = (job: WorkspaceJob | null) => {
      stop();
      signal?.removeEventListener("abort", left);
      resolve(job);
    };
    const left = () => finish(null);
    const stop = client.getQueryCache().subscribe(({ type, query }) => {
      if (query.queryHash !== hash) return;
      const { data, error } = query.state as {
        data?: WorkspaceJob;
        error: unknown;
      };
      if (data && ended(data)) finish(data);
      else if (
        type === "removed" ||
        (axios.isAxiosError(error) &&
          [403, 404].includes(error.response?.status ?? 0))
      )
        finish(null);
    });
    signal?.addEventListener("abort", left);
  });
}
