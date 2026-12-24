export const AGENT_TASK_KEY = 'agents.run_due';
/** The agentKey of the row that stops every agent of a workspace. */
export const ALL_AGENTS = '*';
export const AGENT_LEASE_MS = 20 * 60_000;
/** New subjects (a channel that just got autopilot) are noticed within this time. */
export const AGENT_DISCOVERY_MS = 24 * 60 * 60_000;
export const AGENT_RETRY_MS = 6 * 60 * 60_000;
export const AGENT_MAX_FAILURES = 3;

type PastRun = { subjectKey: string; status: string; createdAt: Date };

/** Failed runs in a row, newest first. */
export function failuresInRow(runs: PastRun[]) {
  const end = runs.findIndex((run) => run.status !== 'FAILED');
  return end < 0 ? runs.length : end;
}

/**
 * When a subject is due again. A success waits the whole interval, a failure is
 * retried a few times and then waits for the next cycle, a stopped run repeats at once.
 */
export function subjectDueAt(
  runsNewestFirst: PastRun[],
  intervalMs: number,
  now: Date,
) {
  const [last] = runsNewestFirst;
  if (!last || last.status === 'STOPPED') return now;
  const failures = failuresInRow(runsNewestFirst);
  const wait =
    failures > 0 && failures < AGENT_MAX_FAILURES ? AGENT_RETRY_MS : intervalMs;
  return new Date(last.createdAt.getTime() + wait);
}
