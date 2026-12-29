/** Bound calendar snapshots by their displayed interval and proximity to today. */
export function isCurrentCalendarRange(value: unknown): boolean {
  const range = value as { from?: unknown; to?: unknown } | undefined;
  const from = typeof range?.from === "string" ? Date.parse(range.from) : NaN;
  const to = typeof range?.to === "string" ? Date.parse(range.to) : NaN;
  const windowMs = 45 * 24 * 60 * 60_000;
  const now = Date.now();
  return Number.isFinite(from) && Number.isFinite(to) && to > from &&
    to - from <= windowMs && from >= now - windowMs && to <= now + windowMs;
}

const identified = (value: unknown) => typeof value === "string" && value.length > 0;

/** A null result leaves unrelated schedule query policies to the caller. */
export function isPersistedDashboardRead(key: readonly unknown[]): boolean | null {
  if (key[1] === "occurrences" && key.length === 6) {
    return identified(key[2]) && identified(key[4]) && identified(key[5]) && isCurrentCalendarRange(key[3]);
  }
  if (key[1] === "calendar" && key[2] === "dashboard") {
    return key.length === 7 && identified(key[3]) && identified(key[6]) &&
      Array.isArray(key[4]) && key[4].length > 0 && key[4].length <= 100 && isCurrentCalendarRange(key[5]);
  }
  return null;
}

export function isDashboardQuery(key: readonly unknown[]) {
  if (key[0] === "telegram-channels") return key[1] === "select" && key.length === 6;
  return key[0] === "telegram-publication-schedules" &&
    ((key[1] === "calendar" && key[2] === "dashboard" && key.length === 7) ||
     (key[1] === "occurrences" && key.length === 6));
}

export function accessDenied(error: unknown) {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  return status === 401 || status === 403;
}
