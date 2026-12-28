import type { WorkspaceJob as WorkspaceJobRow } from '@prisma/client';
import type {
  WorkspaceJob,
  WorkspaceJobKind,
  WorkspaceJobPhase,
  WorkspaceJobStatus,
  WorkspaceJobStepFailure,
  WorkspaceJobSummary,
  WorkspaceJobSubjectType,
} from '@telegram-system/shared';
import { WORKSPACE_JOB_ATTEMPTS_EXHAUSTED } from './workspace-job-retry';

/** A job as read models see it: never with its payload. */
export type WorkspaceJobView = Omit<
  WorkspaceJobRow,
  'payload' | 'payloadHash' | 'result'
>;

export const WORKSPACE_JOB_RETENTION_MS = 14 * 86_400_000;
const FAST_POLL_MS = 2_000;
const SLOW_POLL_MS = 5_000;
const FAST_POLL_WINDOW_MS = 120_000;
const MAX_POLL_MS = 60_000;

export function isActiveWorkspaceJob(status: string) {
  return status === 'QUEUED' || status === 'RUNNING';
}

/** The server owns the polling cadence, so its cost can be tuned in one place. */
export function nextPollInMs(
  row: Pick<
    WorkspaceJobRow,
    'status' | 'createdAt' | 'startedAt' | 'nextAttemptAt'
  >,
  now: number,
) {
  if (!isActiveWorkspaceJob(row.status)) return null;
  const untilRetry =
    row.status === 'QUEUED' && row.nextAttemptAt
      ? row.nextAttemptAt.getTime() - now
      : 0;
  const cadence =
    now - (row.startedAt ?? row.createdAt).getTime() < FAST_POLL_WINDOW_MS
      ? FAST_POLL_MS
      : SLOW_POLL_MS;
  return Math.min(MAX_POLL_MS, Math.max(cadence, untilRetry));
}

/** What a card of the subject shows while its job runs. */
export function toWorkspaceJobSummary(
  row: Pick<
    WorkspaceJobRow,
    | 'id'
    | 'kind'
    | 'status'
    | 'phase'
    | 'progressCompleted'
    | 'progressTotal'
    | 'failedCount'
  >,
): WorkspaceJobSummary {
  return {
    id: row.id,
    kind: row.kind as WorkspaceJobKind,
    status: row.status as WorkspaceJobStatus,
    progress: {
      phase: row.phase as WorkspaceJobPhase,
      completed: row.progressCompleted,
      total: row.progressTotal,
      failed: row.failedCount,
    },
  };
}

export function toWorkspaceJob(
  row: WorkspaceJobView,
  /** `canManage`: the viewer may edit the subject, so may cancel and retry. */
  viewer: { kindSupported: boolean; canManage: boolean },
  now = Date.now(),
): WorkspaceJob {
  const active = isActiveWorkspaceJob(row.status);
  const failures = Array.isArray(row.failures)
    ? (row.failures as unknown as WorkspaceJobStepFailure[])
    : [];
  return {
    ...toWorkspaceJobSummary(row),
    subject:
      row.subjectType && row.subjectId
        ? {
            type: row.subjectType as WorkspaceJobSubjectType,
            id: row.subjectId,
            title: row.subjectTitle ?? '',
          }
        : null,
    failures,
    failuresTruncated: row.failedCount > failures.length,
    error: row.errorCode ? { code: row.errorCode } : null,
    cancelRequested: Boolean(row.cancelRequestedAt),
    canCancel: viewer.canManage && active && !row.cancelRequestedAt,
    canRetry:
      viewer.canManage &&
      viewer.kindSupported &&
      (row.status === 'PARTIAL' || row.status === 'FAILED') &&
      row.errorCode !== WORKSPACE_JOB_ATTEMPTS_EXHAUSTED,
    nextPollInMs: nextPollInMs(row, now),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    acknowledgedAt: row.acknowledgedAt?.toISOString() ?? null,
  };
}
