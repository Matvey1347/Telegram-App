const AUTO_RETRY_PAUSES_MS = [15_000, 60_000, 300_000, 900_000];

/** A job is claimed at most this many times before it fails for good. */
export const WORKSPACE_JOB_MAX_ATTEMPTS = AUTO_RETRY_PAUSES_MS.length + 1;

/**
 * When to run a job again after an infrastructure failure of its current
 * attempt, or `null` when it must fail: the attempts are used up, or the
 * pause would end at or after the earliest publication instant of its steps.
 * Only infrastructure failures come here; a refusal by Telegram or a domain
 * error of a step is recorded by the handler and never retried automatically.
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
