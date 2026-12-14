const AUTO_RETRY_PAUSES_MS = [15_000, 60_000, 300_000, 900_000];

/** A job is claimed at most this many times before it fails for good. */
export const WORKSPACE_JOB_MAX_ATTEMPTS = AUTO_RETRY_PAUSES_MS.length + 1;

/** Kept by a job that used up its claims; such a job cannot be retried. */
export const WORKSPACE_JOB_ATTEMPTS_EXHAUSTED =
  'WORKSPACE_JOB_ATTEMPTS_EXHAUSTED';

/**
 * When to run a job again after a failure of its current attempt, or `null`
 * when it must fail: the attempts are used up, or the pause would end at or
 * after the earliest publication instant of its steps.
 *
 * The runner asks only when no step was in flight, so no remote call can be
 * repeated by this retry.
 */
export function nextAutoRetryAt(
  job: { attemptCount: number; deadlineAt: Date | null },
  now: number,
) {
  const pause = AUTO_RETRY_PAUSES_MS[job.attemptCount - 1];
  if (pause === undefined) return null;
  const at = now + pause;
  return job.deadlineAt && at >= job.deadlineAt.getTime() ? null : new Date(at);
}

/** What a manual retry writes: the job starts over, its progress is kept. */
export function requeued(job: { deadlineAt: Date | null }, now: Date) {
  return {
    status: 'QUEUED' as const,
    failedCount: 0,
    failures: [],
    errorCode: null,
    attemptCount: 0,
    nextAttemptAt: null,
    cancelRequestedAt: null,
    acknowledgedAt: null,
    startedAt: null,
    finishedAt: null,
    expiresAt: null,
    // A deadline that has passed would put the job ahead of every other and
    // forbid its automatic retries.
    ...(job.deadlineAt && job.deadlineAt <= now ? { deadlineAt: null } : {}),
  };
}
