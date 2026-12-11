// Development-only: the owner's rules for which subscription account an agent
// may start work on. Machine-local policy lives in
// ~/.config/nexeloq-agents/config.json ("accounts", "codexInstanceAccounts");
// percentages come from usage-collect.mjs. Rules: docs/agents/PROGRESS_AND_USAGE.md.

// Every account keeps at least this share of its weekly limit free.
export const DEFAULT_MIN_FREE_WEEKLY_PCT = 10;

export function accountForInstance(instance, family, config = {}) {
  if (family === "claude") return "claude";
  return config.codexInstanceAccounts?.[instance] ?? null;
}

const minutes = (hhmm) => {
  const [h, m] = String(hhmm).split(":").map(Number);
  return h * 60 + (m || 0);
};

// The evening reserve protects a 5-hour window that is still running at the
// start of the evening, so it applies from five hours before `from` to `to`.
export function inEveningGuard(evening, now = new Date()) {
  if (!evening) return false;
  const day = 24 * 60;
  const t = now.getHours() * 60 + now.getMinutes();
  const start = (minutes(evening.from) - 5 * 60 + day) % day;
  const end = minutes(evening.to);
  return start <= end ? t >= start && t < end : t >= start || t < end;
}

// Returns why an instance must not get new work, or null when it may.
export function checkPolicy({ instance, family, config = {}, usage = {}, now = new Date() }) {
  const accountId = accountForInstance(instance, family, config);
  const policy = (accountId && config.accounts?.[accountId]) || {};
  const name = policy.label ?? accountId ?? instance;
  if (policy.blocked) return `${name}: аккаунт не используется по правилу владельца`;
  const reading = usage.accounts?.find((a) => a.id === accountId);
  if (!reading) return null;
  const minFree = policy.minFreeWeeklyPct ?? DEFAULT_MIN_FREE_WEEKLY_PCT;
  if (reading.weeklyPct !== undefined && reading.weeklyPct >= 100 - minFree) {
    const resets = reading.weeklyResetsAt && Date.parse(reading.weeklyResetsAt) <= now.getTime();
    if (!resets) return `${name}: неделя ${reading.weeklyPct}%, резерв ${minFree}%`;
  }
  const ev = policy.evening;
  if (ev && reading.fiveHourPct !== undefined && inEveningGuard(ev, now)) {
    const resets = reading.fiveHourResetsAt && Date.parse(reading.fiveHourResetsAt) <= now.getTime();
    if (!resets && reading.fiveHourPct >= 100 - ev.minFreeFiveHourPct)
      return `${name}: 5 ч ${reading.fiveHourPct}%, вечерний резерв ${ev.minFreeFiveHourPct}%`;
  }
  return null;
}
