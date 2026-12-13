// Development-only: the owner's rules for which subscription account an agent
// may start work on. Machine-local policy lives in
// ~/.config/nexeloq-agents/config.json ("accounts", "codexInstanceAccounts");
// percentages come from usage-collect.mjs. Rules: docs/agents/PROGRESS_AND_USAGE.md.

// Every account keeps at least this share of its weekly limit free.
export const DEFAULT_MIN_FREE_WEEKLY_PCT = 10;
// Fable may use at most half of the Max weekly limit; we stop a little earlier.
export const DEFAULT_FABLE_MAX_WEEKLY_PCT = 45;
// 22:00 in Europe/Warsaw on 14 December 2026.
const PLUS_PERMISSION_END = Date.parse("2026-12-14T21:00:00Z");
const MAX_PLUS_OBSERVATION_AGE_MS = 60 * 60 * 1000;

export function enabledProviderInstances(settings, config) {
  const out = { claude: [], codex: [] };
  for (const [id, profile] of Object.entries(settings.providerInstances ?? {})) {
    if (profile.enabled === false) continue;
    if (profile.driver === "claudeAgent") out.claude.push(id);
    if (profile.driver === "codex") out.codex.push(id);
  }
  const route = config.temporaryCodexPlus;
  const first = [route?.plusInstance, route?.proInstance, ...(config.codexFirst ?? [])];
  const rank = (id) => first.includes(id) ? first.indexOf(id) : first.length;
  out.codex.sort((a, b) => rank(a) - rank(b));
  return out;
}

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
  const t = evening.timeZone
    ? minutes(new Intl.DateTimeFormat("en-GB", {
      timeZone: evening.timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(now))
    : now.getHours() * 60 + now.getMinutes();
  const start = (minutes(evening.from) - 5 * 60 + day) % day;
  const end = minutes(evening.to);
  return start <= end ? t >= start && t < end : t >= start || t < end;
}

// Returns why an instance must not get new work, or null when it may.
export function checkPolicy({ instance, family, model = "", config = {}, usage = {}, now = new Date() }) {
  const accountId = accountForInstance(instance, family, config);
  const policy = (accountId && config.accounts?.[accountId]) || {};
  const name = policy.label ?? accountId ?? instance;
  const accountReading = usage.accounts?.find((a) => a.id === accountId);
  const route = config.temporaryCodexPlus;
  const isTemporaryPlus = family === "codex" && Boolean(route?.plusInstance && route.plusInstance === instance);
  let reading = accountReading;
  if (isTemporaryPlus) {
    const proAccount = accountForInstance(route.proInstance, family, config);
    if (policy.blocked || route.accessConfirmed !== true || !accountId || !proAccount || proAccount === accountId || !(now.getTime() < PLUS_PERMISSION_END))
      return `${name}: нет действующего подтверждения доступа к Plus`;
    reading = usage.codexInstanceQuotas?.[instance];
    const age = now.getTime() - Date.parse(reading?.observedAt);
    if (reading?.plan !== "plus" || !(age >= 0 && age <= MAX_PLUS_OBSERVATION_AGE_MS) ||
        !["weekly", "fiveHour"].every((window) => Number.isFinite(reading[`${window}Pct`]) &&
          Date.parse(reading[`${window}ResetsAt`]) > now.getTime()))
      return `${name}: резерв Plus не подтверждён последним наблюдением T3`;
  } else if (policy.blocked || (family === "codex" &&
      (usage.codexInstanceQuotas?.[instance]?.plan ?? accountReading?.plan) === "plus")) {
    return `${name}: аккаунт не используется по правилу владельца`;
  }
  if (!reading) return null;
  const minFree = isTemporaryPlus
    ? Math.max(20, policy.minFreeWeeklyPct ?? 0)
    : policy.minFreeWeeklyPct ?? DEFAULT_MIN_FREE_WEEKLY_PCT;
  if (reading.weeklyPct !== undefined && reading.weeklyPct >= 100 - minFree) {
    const resets = reading.weeklyResetsAt && Date.parse(reading.weeklyResetsAt) <= now.getTime();
    if (!resets) return `${name}: неделя ${reading.weeklyPct}%, резерв ${minFree}%`;
  }
  if (/fable/i.test(model) && reading.fableWeeklyPct !== undefined) {
    const cap = policy.fableMaxWeeklyPct ?? DEFAULT_FABLE_MAX_WEEKLY_PCT;
    const resets = reading.fableWeeklyResetsAt && Date.parse(reading.fableWeeklyResetsAt) <= now.getTime();
    if (!resets && reading.fableWeeklyPct >= cap) return `${name}: Fable ${reading.fableWeeklyPct}% недели, потолок ${cap}%`;
  }
  if (reading.fiveHourPct >= 100 &&
      !(Date.parse(reading.fiveHourResetsAt) <= now.getTime()))
    return `${name}: 5-часовой лимит исчерпан`;
  const ev = isTemporaryPlus ? {
    from: "20:00", to: "22:00", ...policy.evening,
    timeZone: "Europe/Warsaw",
    minFreeFiveHourPct: Math.max(30, policy.evening?.minFreeFiveHourPct ?? 0),
  } : policy.evening;
  if (ev && reading.fiveHourPct !== undefined && inEveningGuard(ev, now)) {
    const resets = reading.fiveHourResetsAt && Date.parse(reading.fiveHourResetsAt) <= now.getTime();
    if (!resets && reading.fiveHourPct >= 100 - ev.minFreeFiveHourPct)
      return `${name}: 5 ч ${reading.fiveHourPct}%, вечерний резерв ${ev.minFreeFiveHourPct}%`;
  }
  return null;
}
