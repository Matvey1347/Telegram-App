// Railway sends SIGTERM and waits RAILWAY_DEPLOYMENT_DRAINING_SECONDS (service
// variable, 30 s) before SIGKILL. The supervisor must force-kill children only
// after they had time to finish an in-flight Telegram call, and before Railway
// kills the whole container.
export const RAILWAY_DRAINING_SECONDS = 30;
export const CHILD_SHUTDOWN_TIMEOUT_MS = 25_000;
