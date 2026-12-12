"use client";

import {
  createContext,
  type PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import axios from "axios";
import {
  WORKSPACE_JOB_ACTIVE_STATUSES,
  type WorkspaceJob,
  type WorkspaceJobStatus,
} from "@telegram-system/shared";
import { useAuth } from "@/hooks/use-auth";
import { useDocumentVisibility } from "@/hooks/use-document-visibility";
import { workspaceJobsApi } from "@/lib/api";
import { workspaceJobKeys } from "@/lib/query-keys";
import { workspaceJobKinds } from "@/lib/workspace-job-kinds";
import { type TranslationFunction, useOptionalI18n } from "./i18n-provider";
import { useAppToast } from "./toast-provider";

const FAILED_READ_POLL_MS = 15_000;
const SEED_FRESH_MS = 1_000;
const untranslated: TranslationFunction = (key) => key;
const toastId = (id: string) => `workspace-job:${id}`;
type Outcome = Exclude<
  WorkspaceJobStatus,
  (typeof WORKSPACE_JOB_ACTIVE_STATUSES)[number]
>;
const unfinished = (job: WorkspaceJob) =>
  (WORKSPACE_JOB_ACTIVE_STATUSES as readonly string[]).includes(job.status);

type WorkspaceJobsContextValue = {
  /** Follows a job this tab has just had admitted or retried. */
  track: (job: WorkspaceJob) => void;
  cancel: (id: string) => Promise<WorkspaceJob>;
  retry: (id: string) => Promise<WorkspaceJob>;
};

const WorkspaceJobsContext = createContext<WorkspaceJobsContextValue | null>(
  null,
);

/**
 * The only reader of server jobs in the app: restores their progress toasts
 * after a reload, follows them while the tab is visible and shows each
 * outcome once. See docs/architecture/SERVER_JOBS.md.
 */
export function WorkspaceJobsProvider({ children }: PropsWithChildren) {
  const { isAuthenticated } = useAuth();
  const client = useQueryClient();
  const visible = useDocumentVisibility();
  const [admitted, setAdmitted] = useState<string[]>([]);
  const [shown] = useState(() => new Set<string>());

  // One read when the shell loads and one on each return to the tab.
  const { data: listed } = useQuery({
    queryKey: workspaceJobKeys.active(),
    queryFn: async ({ signal }) => {
      const jobs = await workspaceJobsApi.active(signal);
      // A job already followed keeps the state of its own reads: a list
      // answer may be older, and progress must never step back.
      jobs.forEach((job) =>
        client.setQueryData<WorkspaceJob>(
          workspaceJobKeys.detail(job.id),
          (known) => known ?? job,
        ),
      );
      return jobs.map((job) => job.id);
    },
    enabled: isAuthenticated && visible,
    staleTime: 0,
    retry: false,
  });

  const track = useCallback(
    (job: WorkspaceJob) => {
      const queryKey = workspaceJobKeys.detail(job.id);
      // A read still in flight is older than this answer and must not land
      // on top of it.
      void client
        .cancelQueries({ queryKey })
        .then(() => client.setQueryData(queryKey, job));
      setAdmitted((ids) => (ids.includes(job.id) ? ids : [...ids, job.id]));
    },
    [client],
  );
  const settle = useCallback(
    (id: string) => {
      // An acknowledged job is no longer in the server's list either.
      client.setQueryData<string[]>(workspaceJobKeys.active(), (ids) =>
        ids?.filter((other) => other !== id),
      );
      setAdmitted((ids) => ids.filter((other) => other !== id));
    },
    [client],
  );
  const value = useMemo<WorkspaceJobsContextValue>(() => {
    const act = (action: "cancel" | "retry") => async (id: string) => {
      const job = await workspaceJobsApi[action](id);
      track(job);
      return job;
    };
    return { track, cancel: act("cancel"), retry: act("retry") };
  }, [track]);

  const ids = isAuthenticated
    ? [...new Set([...(listed ?? []), ...admitted])]
    : [];
  return (
    <WorkspaceJobsContext.Provider value={value}>
      {children}
      {ids.map((id) => (
        <WorkspaceJobFollower
          key={id}
          id={id}
          shown={shown}
          cancel={value.cancel}
          onSettled={settle}
        />
      ))}
    </WorkspaceJobsContext.Provider>
  );
}

function WorkspaceJobFollower({
  id,
  shown,
  cancel,
  onSettled,
}: {
  id: string;
  shown: Set<string>;
  cancel: (id: string) => Promise<WorkspaceJob>;
  onSettled: (id: string) => void;
}) {
  const client = useQueryClient();
  const visible = useDocumentVisibility();
  const { startOperation, dismissOperation, pushToast } = useAppToast();
  const t = useOptionalI18n()?.t ?? untranslated;
  const live = useRef(false);
  const { data: job, error } = useQuery({
    queryKey: workspaceJobKeys.detail(id),
    queryFn: ({ signal }) => workspaceJobsApi.get(id, signal),
    // Returning to the tab reads the job once; a fresh seed is not re-read.
    enabled: visible,
    staleTime: SEED_FRESH_MS,
    retry: false,
    // Bounded: a visible tab, an unfinished job, the pace the server asks for.
    refetchInterval: ({ state }) => {
      const next = state.data?.nextPollInMs ?? null;
      if (next === null) return false;
      return state.status === "error"
        ? Math.max(next, FAILED_READ_POLL_MS)
        : next;
    },
  });
  const gone = axios.isAxiosError(error) && error.response?.status === 404;

  useEffect(() => {
    if (gone) {
      onSettled(id);
      return;
    }
    if (!job) return;
    const kind = workspaceJobKinds[job.kind];
    const title = [t(kind?.title ?? "workspaceJobs.title"), job.subject?.title]
      .filter(Boolean)
      .join(" · ");
    const { completed, total, failed } = job.progress;
    if (unfinished(job)) {
      live.current = true;
      const stopping = job.cancelRequested;
      startOperation({
        id: toastId(id),
        title,
        message: stopping
          ? t("workspaceJobs.stopping")
          : job.status === "QUEUED"
            ? t("workspaceJobs.queued")
            : t(`workspaceJobs.phase.${job.progress.phase}`),
        current: completed,
        total,
        // A refused cancel changes nothing: the next read shows the job again.
        onCancel:
          job.canCancel && !stopping
            ? () => void cancel(id).catch(() => undefined)
            : undefined,
      });
      return;
    }
    // An outcome is shown to someone looking at the tab, and only once.
    const outcome = `${id}:${job.finishedAt}`;
    if (!visible || shown.has(outcome)) return;
    shown.add(outcome);
    live.current = false;
    const handle = startOperation({ id: toastId(id), title, message: "" });
    const message = t(`workspaceJobs.result.${job.status as Outcome}`, {
      completed,
      total,
      failed,
    });
    if (job.status === "CANCELLED") {
      handle.dismiss();
      pushToast(`${title}\n${message}`, "info");
    } else if (job.status === "SUCCEEDED") {
      handle.succeed({ title, message });
    } else {
      handle.fail({ title, message, code: job.error?.code });
    }
    void (async () => {
      // Acknowledging also drops this user's cached API reads on the server,
      // so the refresh below sees what the job has written.
      if (!job.acknowledgedAt) {
        await workspaceJobsApi.acknowledge(id).catch(() => undefined);
      }
      await Promise.all(
        (kind?.refresh(job) ?? []).map((queryKey) =>
          client.invalidateQueries({ queryKey }),
        ),
      );
      onSettled(id);
    })();
  }, [
    cancel,
    client,
    gone,
    id,
    job,
    onSettled,
    pushToast,
    shown,
    startOperation,
    t,
    visible,
  ]);

  // Sign-out or a job that is gone: its progress toast must not stay.
  useEffect(
    () => () => {
      if (live.current) dismissOperation(toastId(id));
    },
    [dismissOperation, id],
  );
  return null;
}

export function useWorkspaceJobs() {
  const context = useContext(WorkspaceJobsContext);
  if (!context) {
    throw new Error(
      "useWorkspaceJobs must be used within WorkspaceJobsProvider",
    );
  }
  return context;
}

/**
 * The server state of one job for a section. Only jobs followed by the
 * provider are polled; a section never starts its own polling.
 */
export function useWorkspaceJob(id: string | null | undefined) {
  const { cancel, retry } = useWorkspaceJobs();
  const { data } = useQuery({
    queryKey: workspaceJobKeys.detail(id ?? ""),
    queryFn: ({ signal }) => workspaceJobsApi.get(id ?? "", signal),
    enabled: Boolean(id),
    staleTime: Infinity,
    placeholderData: undefined,
    retry: false,
  });
  return useMemo(
    () => ({
      job: id ? (data ?? null) : null,
      cancel: () => cancel(id ?? ""),
      retry: () => retry(id ?? ""),
    }),
    [cancel, data, id, retry],
  );
}
