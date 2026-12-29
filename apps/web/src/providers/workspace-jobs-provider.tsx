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
import {
  type QueryClient,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import axios from "axios";
import {
  TELEGRAM_POSTS_ERROR_KEYS,
  WORKSPACE_JOB_ACTIVE_STATUSES,
  type WorkspaceJob,
  type WorkspaceJobStatus,
} from "@telegram-system/shared";
import type { TranslationKey } from "@/i18n/catalog";
import { useAuth } from "@/hooks/use-auth";
import { useDocumentVisibility } from "@/hooks/use-document-visibility";
import { withFreshApiReads, workspaceJobsApi } from "@/lib/api";
import { workspaceJobKeys } from "@/lib/query-keys";
import { workspaceJobKinds } from "@/lib/workspace-job-kinds";
import { type TranslationFunction, useOptionalI18n } from "./i18n-provider";
import { useAppToast } from "./toast-provider";

const LIST_FRESH_MS = 30_000;
const SEED_FRESH_MS = 1_000;
const FAILED_READ_POLL_MS = 15_000;
const untranslated: TranslationFunction = (key) => key;
const toastId = (id: string) => `workspace-job:${id}`;
type Outcome = Exclude<
  WorkspaceJobStatus,
  (typeof WORKSPACE_JOB_ACTIVE_STATUSES)[number]
>;
const unfinished = (job: WorkspaceJob) =>
  (WORKSPACE_JOB_ACTIVE_STATUSES as readonly string[]).includes(job.status);
const refused = (error: unknown, ...statuses: number[]) =>
  axios.isAxiosError(error) && statuses.includes(error.response?.status ?? 0);

/**
 * Answers about one job can arrive out of order: a list read, a poll and the
 * reply to cancel or retry. The one written later on the server wins, so
 * progress never steps back and an old outcome never hides a retried job.
 */
function newest(known: WorkspaceJob | undefined, incoming: WorkspaceJob) {
  return known && known.updatedAt > incoming.updatedAt ? known : incoming;
}
async function readJob(client: QueryClient, id: string, signal: AbortSignal) {
  const job = await workspaceJobsApi.get(id, signal);
  return newest(client.getQueryData(workspaceJobKeys.detail(id)), job);
}

type WorkspaceJobsContextValue = {
  /** Follows a job this tab has just had admitted or retried. */
  track: (job: WorkspaceJob) => void;
  cancel: (id: string) => Promise<WorkspaceJob>;
  retry: (id: string) => Promise<WorkspaceJob>;
  /**
   * Follows a job someone else started, quietly: its progress for a card and
   * a refresh of the section when it ends, with no toast and nothing
   * acknowledged. Returns the function that stops following.
   */
  watch: (id: string) => () => void;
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
  const { isAuthenticated, user, workspace } = useAuth();
  const client = useQueryClient();
  const visible = useDocumentVisibility();
  // Jobs admitted here belong to one user in one workspace.
  const scope = isAuthenticated ? `${user?.id}:${workspace?.id}` : null;
  const [admitted, setAdmitted] = useState<{
    scope: string | null;
    ids: string[];
  }>({ scope: null, ids: [] });
  // One entry per card that asked: the same job may be on two of them.
  const [watched, setWatched] = useState<{
    scope: string | null;
    ids: string[];
  }>({ scope: null, ids: [] });
  const [shown] = useState(() => new Set<string>());

  const adopt = useCallback(
    (job: WorkspaceJob) =>
      client.setQueryData<WorkspaceJob>(
        workspaceJobKeys.detail(job.id),
        (known) => newest(known, job),
      ),
    [client],
  );
  // Read when the shell loads and on a return to the tab after a while.
  const { data: listed } = useQuery({
    queryKey: workspaceJobKeys.active(),
    queryFn: async ({ signal }) => {
      const jobs = await workspaceJobsApi.active(signal);
      jobs.forEach(adopt);
      return jobs.map((job) => job.id);
    },
    enabled: Boolean(scope) && visible,
    staleTime: LIST_FRESH_MS,
    retry: false,
  });
  // Keep restored jobs until handled, even if another tab acknowledges them.
  // The list can arrive before the workspace switch updates the auth scope.
  useEffect(() => {
    if (!scope || !listed?.length) return;
    // Persist the observation across later list reads and scope updates.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAdmitted((current) => ({
      scope,
      ids: [
        ...new Set([
          ...(current.scope === scope ? current.ids : []),
          ...listed,
        ]),
      ],
    }));
  }, [listed, scope]);

  const track = useCallback(
    (job: WorkspaceJob) => {
      adopt(job);
      setAdmitted((current) => ({
        scope,
        ids: [
          ...new Set([...(current.scope === scope ? current.ids : []), job.id]),
        ],
      }));
    },
    [adopt, scope],
  );
  const settle = useCallback(
    (id: string) => {
      // An acknowledged job is no longer in the server's list either.
      client.setQueryData<string[]>(workspaceJobKeys.active(), (ids) =>
        ids?.filter((other) => other !== id),
      );
      setAdmitted((current) => ({
        ...current,
        ids: current.ids.filter((other) => other !== id),
      }));
    },
    [client],
  );
  const watch = useCallback(
    (id: string) => {
      setWatched((current) => ({
        scope,
        ids: [...(current.scope === scope ? current.ids : []), id],
      }));
      return () =>
        setWatched((current) => {
          const at = current.ids.indexOf(id);
          return at < 0
            ? current
            : { ...current, ids: current.ids.filter((_, i) => i !== at) };
        });
    },
    [scope],
  );
  const unwatch = useCallback(
    (id: string) =>
      setWatched((current) => ({
        ...current,
        ids: current.ids.filter((other) => other !== id),
      })),
    [],
  );
  const value = useMemo<WorkspaceJobsContextValue>(() => {
    const act = (action: "cancel" | "retry") => async (id: string) => {
      const job = await workspaceJobsApi[action](id);
      track(job);
      return job;
    };
    return { track, cancel: act("cancel"), retry: act("retry"), watch };
  }, [track, watch]);

  const ids = scope
    ? [
        ...new Set([
          ...(listed ?? []),
          ...(admitted.scope === scope ? admitted.ids : []),
        ]),
      ]
    : [];
  // A job of the user's own is followed aloud, whoever else looks at it.
  const quiet =
    scope && watched.scope === scope
      ? [...new Set(watched.ids)].filter((id) => !ids.includes(id))
      : [];
  return (
    <WorkspaceJobsContext.Provider value={value}>
      {children}
      {[...ids, ...quiet].map((id, index) => (
        <WorkspaceJobFollower
          key={id}
          id={id}
          quiet={index >= ids.length}
          shown={shown}
          cancel={value.cancel}
          onSettled={index >= ids.length ? unwatch : settle}
        />
      ))}
    </WorkspaceJobsContext.Provider>
  );
}

function WorkspaceJobFollower({
  id,
  quiet,
  shown,
  cancel,
  onSettled,
}: {
  id: string;
  /** Someone else's job: polled for a card, never announced. */
  quiet: boolean;
  shown: Set<string>;
  cancel: (id: string) => Promise<WorkspaceJob>;
  onSettled: (id: string) => void;
}) {
  const client = useQueryClient();
  const visible = useDocumentVisibility();
  const { startOperation, pushToast } = useAppToast();
  const t = useOptionalI18n()?.t ?? untranslated;
  const progressToast = useRef<ReturnType<typeof startOperation> | null>(null);
  // The outcome being handled, so that it is handled once.
  const settling = useRef<string | null>(null);
  const { data: job, error } = useQuery({
    queryKey: workspaceJobKeys.detail(id),
    queryFn: ({ signal }) => readJob(client, id, signal),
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
  // Deleted, another workspace, or access to it was taken away.
  const lost = refused(error, 403, 404);

  useEffect(() => {
    if (lost) {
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
      settling.current = null;
      if (quiet) return;
      const stopping = job.cancelRequested;
      progressToast.current = startOperation({
        id: toastId(id),
        title,
        message: stopping
          ? t("workspaceJobs.stopping")
          : job.status === "QUEUED"
            ? t("workspaceJobs.queued")
            : t(`workspaceJobs.phase.${job.progress.phase}`),
        current: completed,
        total,
        onCancel:
          job.canCancel && !stopping
            ? () =>
                void cancel(id).catch((reason: unknown) => {
                  // Already finishing: the next read shows the outcome.
                  if (refused(reason, 409)) return;
                  pushToast(t("common.error.generic"), "error");
                })
            : undefined,
      });
      return;
    }
    const told = `${id}:${job.finishedAt}`;
    // A watched job that turns out to be the user's is told to them as well.
    const outcome = quiet ? `watch:${told}` : told;
    // An outcome is shown to someone looking at the tab.
    if (!visible || settling.current === outcome) return;
    settling.current = outcome;
    // Not again in this tab, and not what another tab has acknowledged.
    const fresh = !shown.has(outcome);
    const unseen = fresh && (quiet ? !shown.has(told) : !job.acknowledgedAt);
    shown.add(outcome);
    // Met before, and maybe retried since: the read on mount will tell, and
    // the watch ends with its card.
    if (quiet && !unseen) return;
    // Its author is told; a watcher only gets the section refreshed.
    if (unseen && !quiet) {
      const result = startOperation({ id: toastId(id), title, message: "" });
      const counts = t(`workspaceJobs.result.${job.status as Outcome}`, {
        completed,
        total,
        failed,
      });
      // One reason is told; the section keeps the rest in view.
      const first = job.failures.find((failure) => failure.title);
      const known = TELEGRAM_POSTS_ERROR_KEYS[
        first?.error.code as keyof typeof TELEGRAM_POSTS_ERROR_KEYS
      ] as TranslationKey | undefined;
      const reason = known
        ? t(known, first?.error.params)
        : first?.error.message;
      const message = first
        ? `${counts}\n${[first.title, reason].filter(Boolean).join(": ")}`
        : counts;
      if (job.status === "CANCELLED") {
        result.dismiss();
        pushToast(`${title}\n${message}`, "info");
      } else if (job.status === "SUCCEEDED") {
        result.succeed({ title, message });
      } else {
        result.fail({ title, message, code: job.error?.code });
      }
    } else {
      progressToast.current?.dismiss();
    }
    progressToast.current = null;
    void (async () => {
      // An acknowledgement lost earlier is sent again, quietly.
      if (!quiet && !job.acknowledgedAt) {
        await workspaceJobsApi.acknowledge(id).catch(() => undefined);
      }
      if (fresh) {
        // Read past any answer cached before the job's last write.
        await withFreshApiReads(() =>
          Promise.all(
            (kind?.refresh(job) ?? []).map((queryKey) =>
              client.invalidateQueries({ queryKey }),
            ),
          ),
        ).catch(() => undefined);
      }
      // Retried meanwhile: it is being followed again.
      if (settling.current === outcome) onSettled(id);
    })();
  }, [
    cancel,
    client,
    id,
    job,
    lost,
    onSettled,
    pushToast,
    quiet,
    shown,
    startOperation,
    t,
    visible,
  ]);

  // Sign-out or a job that is gone: its progress toast must not stay.
  useEffect(() => () => progressToast.current?.dismiss(), []);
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
 * The server state of one job for a section. Only jobs the provider follows
 * are polled: the signed-in user's own, those passed to `track` and, with
 * `watch`, a job of another member shown on a card. Any other job is read
 * once, and a section never starts its own polling.
 */
export function useWorkspaceJob(
  id: string | null | undefined,
  { watch: watching = false }: { watch?: boolean } = {},
) {
  const { cancel, retry, watch } = useWorkspaceJobs();
  const client = useQueryClient();
  useEffect(
    () => (id && watching ? watch(id) : undefined),
    [id, watch, watching],
  );
  const { data, isLoading, error } = useQuery({
    queryKey: workspaceJobKeys.detail(id ?? ""),
    queryFn: ({ signal }) => readJob(client, id ?? "", signal),
    enabled: Boolean(id),
    staleTime: Infinity,
    placeholderData: undefined,
    retry: false,
  });
  return useMemo(
    () => ({
      job: id ? (data ?? null) : null,
      isLoading: Boolean(id) && isLoading,
      error: id ? error : null,
      cancel: id ? () => cancel(id) : undefined,
      retry: id ? () => retry(id) : undefined,
    }),
    [cancel, data, error, id, isLoading, retry],
  );
}
