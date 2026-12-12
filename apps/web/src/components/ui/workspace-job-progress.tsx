"use client";

import {
  WORKSPACE_JOB_ACTIVE_STATUSES,
  type WorkspaceJobSummary,
} from "@telegram-system/shared";
import type { TranslationFunction } from "@/providers/i18n-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useWorkspaceJob } from "@/providers/workspace-jobs-provider";

const untranslated: TranslationFunction = (key) => key;

/**
 * Progress of the job working on the entity of a card, for every member who
 * sees the card. The summary read with the list is the first frame; from then
 * on the shared provider follows the job, without a toast for this member.
 */
export function WorkspaceJobProgress({
  summary,
  className = "",
}: {
  summary: WorkspaceJobSummary;
  className?: string;
}) {
  const t = useOptionalI18n()?.t ?? untranslated;
  const { job } = useWorkspaceJob(summary.id, { watch: true });
  // A list read later than the last poll must not step the progress back.
  const shown =
    job && job.progress.completed >= summary.progress.completed ? job : summary;
  if (
    !(WORKSPACE_JOB_ACTIVE_STATUSES as readonly string[]).includes(shown.status)
  )
    return null;
  const { phase, completed, total } = shown.progress;
  const stage = job?.cancelRequested
    ? t("workspaceJobs.stopping")
    : shown.status === "QUEUED"
      ? t("workspaceJobs.queued")
      : t(`workspaceJobs.phase.${phase}`);
  return (
    <div
      className={`rounded-lg border border-blue-900/70 bg-blue-950/20 p-3 text-xs text-blue-100 ${className}`}
    >
      <p className="flex items-center justify-between gap-2 font-medium">
        <span className="truncate">{stage}</span>
        <span className="shrink-0 tabular-nums">
          {completed} / {total}
        </span>
      </p>
      {/* Not a live region: it changes with every poll. */}
      <div
        role="progressbar"
        aria-label={stage}
        aria-valuemin={0}
        aria-valuemax={Math.max(total, 1)}
        aria-valuenow={completed}
        aria-valuetext={`${completed} / ${total}`}
        className="mt-2 h-1 overflow-hidden rounded-full bg-blue-950"
      >
        <div
          className="h-full rounded-full bg-blue-400 transition-[width] duration-300"
          style={{
            width: `${total ? Math.min(100, (completed / total) * 100) : 0}%`,
          }}
        />
      </div>
    </div>
  );
}
