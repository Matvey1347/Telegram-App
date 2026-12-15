/** Commit SHA of the running Railway deployment; null outside Railway. */
export function deployedCommit(): string | null {
  return process.env.RAILWAY_GIT_COMMIT_SHA ?? null;
}
