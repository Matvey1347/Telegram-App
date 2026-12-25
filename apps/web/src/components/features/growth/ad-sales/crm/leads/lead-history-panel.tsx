"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, ErrorState } from "@/components/ui/primitives";
import { leadDiscoveryApi } from "@/lib/features/growth/lead-discovery-api";
import { leadKeys } from "@/lib/features/growth/lead-discovery-query";
import { useUiText } from "@/i18n/ui-text";

const labels = {
  RUNNING: "Collecting history",
  PAUSING: "Stopping after the current page",
  PAUSED: "Collection paused",
  COMPLETED: "Collection finished",
  FAILED: "Collection stopped because of an error",
} as const;

/** Open only on request; no background polling or per-source reads on page load. */
export function LeadHistoryPanel({
  workspace,
  sourceId,
  enabled,
  canManage,
}: {
  workspace: string;
  sourceId: string;
  enabled: boolean;
  canManage: boolean;
}) {
  const tx = useUiText();
  const client = useQueryClient();
  const key = leadKeys.history(workspace, sourceId);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      leadDiscoveryApi.pipelineProgress(sourceId, signal),
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const action = useMutation({
    mutationFn: (value: "start" | "pause" | "resume") =>
      leadDiscoveryApi.historyAction(sourceId, value),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: key, refetchType: "active" });
    },
    retry: false,
  });
  const progress = query.data;
  const job = progress?.collection;
  const counts = progress?.analysis;
  const active = Boolean(
    progress?.admittedAiOperations ||
    (counts && (counts.waiting || counts.running || counts.other)) ||
    progress?.reconciliationPending,
  );
  const attention = Boolean(
    counts &&
    (counts.needsMetadata ||
      counts.needsMediaAnalysis ||
      counts.failed ||
      counts.unknown),
  );
  const complete = job?.status === "COMPLETED" && !active && !attention;
  const canAct = enabled && canManage && !action.isPending && !query.isFetching;
  const refresh = async () => {
    const result = await query.refetch();
    if (result.isSuccess)
      await Promise.all([
        client.invalidateQueries({
          queryKey: leadKeys.sourcesRoot(workspace),
          refetchType: "active",
        }),
        client.invalidateQueries({
          queryKey: leadKeys.feedRoot(workspace),
          refetchType: "active",
        }),
        client.invalidateQueries({
          queryKey: leadKeys.candidatesRoot(workspace),
          refetchType: "active",
        }),
      ]);
  };
  return (
    <div
      className="mt-3 space-y-2 rounded-lg border border-neutral-700 p-3 text-xs"
      aria-label={tx("Channel history collection")}
    >
      <p className="text-neutral-300">
        {tx("The run collects 90 days of history and automatically analyzes available publications. AI analysis may spend budget within permissions and set limits.")}
      </p>
      {query.isLoading ? <p role="status">{tx("Loading state…")}</p> : null}
      {query.isError ? (
        <ErrorState text={tx("Could not load the collection state.")} onRetry={() => void refresh()} retryLabel={tx("Retry")} />
      ) : null}
      {query.isSuccess ? (
        <>
          <p role="status" className="text-neutral-200">
            {job?.lastErrorCode === "ACCOUNT_NOT_CONNECTED"
              ? tx("Waiting for Telegram connection")
              : job
                ? tx(labels[job.status])
                : tx("Collection has not been started yet")}
          </p>
          {job ? (
            <p className="text-neutral-400">
              {tx("Received from Telegram:")}{" "}{job.received}{" "}{tx("· Pages:")}{" "}{job.pages}
            </p>
          ) : null}
          {job && counts ? (
            <>
              <p className="text-neutral-200">
                {tx("Analysis: waiting")}{" "}{counts.waiting}{" "}{tx("· running")}{" "}{counts.running}{" "}
                {tx("· finished")}{" "}{counts.completed}
              </p>
              <p className="text-neutral-400">
                {tx("Admitted AI operations:")}{" "}{progress.admittedAiOperations}
              </p>
              <p className="text-neutral-400">
                {tx("Need metadata:")}{" "}{counts.needsMetadata}{" "}{tx("· need media analysis:")}{" "}
                {counts.needsMediaAnalysis}{" "}{tx("· errors:")}{" "}{counts.failed}{" "}{tx("· unknown result:")}{" "}{counts.unknown}
                {counts.other ? tx(" · other states: {count}", { count: counts.other }) : ""}
              </p>
              <p role="status" className="text-neutral-200">
                {!progress.analysisEnabled
                  ? tx("Analysis paused")
                  : complete
                    ? tx("Analysis finished, candidates are ready")
                    : attention && !active && job.status === "COMPLETED"
                      ? tx("Some publications need attention")
                      : tx("Analysis continues")}
              </p>
              {!progress.analysisEnabled ? (
                <p className="text-neutral-400">
                  {tx("An already admitted AI request may still be sent or finish and be billed.")}
                </p>
              ) : null}
            </>
          ) : null}
          {job ? (
            <p className="text-neutral-400">
              {job.coverage === "GAPPED"
                ? tx("There are gaps in the history.")
                : tx("History completeness is not confirmed yet.")}
            </p>
          ) : null}
          {job?.status === "FAILED" ? (
            <p className="text-amber-200">
              {tx("Check channel access and the Telegram connection, then resume collection.")}
            </p>
          ) : null}
          {job?.lastErrorCode === "ACCOUNT_NOT_CONNECTED" ? (
            <p className="text-amber-200">
              {tx("Connect a Telegram account: collection resumes once the connection is restored.")}
            </p>
          ) : null}
          {job?.lastErrorCode &&
          job.lastErrorCode !== "ACCOUNT_NOT_CONNECTED" &&
          job.status !== "FAILED" ? (
            <p className="text-amber-200">
              {job.lastErrorCode === "LEAD_DAILY_POST_QUOTA"
                ? tx("Daily publication limit reached. Resume collection later.")
                : tx("Collection stopped because of a limit or error. Check source access and retry.")}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {canManage && !job ? (
              <Button disabled={!canAct} onClick={() => action.mutate("start")}>
                {tx("Analyze 90 days")}
              </Button>
            ) : null}
            {canManage &&
            job?.status === "COMPLETED" &&
            !active &&
            progress?.analysisEnabled ? (
              <Button
                variant="secondary"
                disabled={!canAct}
                onClick={() => action.mutate("start")}
              >
                {tx("Collect again")}
              </Button>
            ) : null}
            {canManage &&
            job &&
            progress?.analysisEnabled &&
            (job.status === "RUNNING" || active) ? (
              <Button
                variant="secondary"
                disabled={!canAct}
                onClick={() => action.mutate("pause")}
              >
                {tx("Pause")}
              </Button>
            ) : null}
            {canManage &&
            (job?.status === "PAUSED" ||
              job?.status === "FAILED" ||
              (job?.status === "COMPLETED" && !progress?.analysisEnabled)) ? (
              <Button
                variant="secondary"
                disabled={!canAct}
                onClick={() => action.mutate("resume")}
              >
                {tx("Resume processing")}
              </Button>
            ) : null}
            {job ? (
              <Button
                variant="secondary"
                disabled={query.isFetching || action.isPending}
                onClick={() => void refresh()}
              >
                {tx("Refresh state")}
              </Button>
            ) : null}
          </div>
        </>
      ) : null}
      {action.isError ? (
        <p role="alert" className="text-amber-200">
          {tx("Could not change the collection state. Check access and retry.")}
        </p>
      ) : null}
    </div>
  );
}
