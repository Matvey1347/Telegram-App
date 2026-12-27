import { CODEX_READ_SOURCE, isProPlan, QUOTA_MAX_AGE_MS } from "./codex-quota-read.mjs";

// Development-only: the owner's rules for which subscription account an agent
// may start work on. Machine-local policy lives in
// ~/.config/nexeloq-agents/config.json ("accounts", "codexInstanceAccounts");
// percentages come from usage-collect.mjs. Rules: docs/agents/PROGRESS_AND_USAGE.md.

// Default for accounts without an owner-specific reserve.
export const DEFAULT_MIN_FREE_WEEKLY_PCT = 10;
// Fable may use at most half of the Max weekly limit; we stop a little earlier.
export const DEFAULT_FABLE_MAX_WEEKLY_PCT = 45;
// 22:00 in Europe/Warsaw on 14 December 2026.
const PLUS_PERMISSION_END = Date.parse("2026-12-14T21:00:00Z");
export const BOGDAN_RESERVES = { minFreeWeeklyPct: 30, minFreeFiveHourPct: 20 };
export const DIMA_NIGHT = { from: "20:00", to: "02:00", timeZone: "Europe/Warsaw", minFreeFiveHourPct: 50 };

// Until the router can interrupt an active turn on stale/low quota, a launch
// cannot safely spend these accounts even when its initial reading is healthy.
// Check both provider instance and account identity so aliases cannot bypass it.
const PROTECTED_INSTANCES = new Set(["codex_2", "codex_4"]);
const PROTECTED_ACCOUNTS = new Set(["d8b71154-7cd1-4bf7-8975-0e7b7dab0f46", "ad6ed4dc-edbf-4d62-8ac1-37ff9dfd0f70"]);

export function enabledProviderInstances(settings, config) {
  const out = { claude: [], codex: [] };
  for (const [id, profile] of Object.entries(settings.providerInstances ?? {})) {
    if (profile.enabled === false) continue;
    if (profile.driver === "claudeAgent") out.claude.push(id);
    if (profile.driver === "codex") out.codex.push(id);
  }
  const route = config.temporaryCodexPlus;
  const first = [route?.bogdanInstance, route?.plusInstance, route?.proInstance, ...(config.codexFirst ?? [])];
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
export function inEveningGuard(evening, now = new Date(), leadMinutes = 300) {
  if (!evening) return false;
  const day = 24 * 60;
  const t = evening.timeZone
    ? minutes(new Intl.DateTimeFormat("en-GB", {
      timeZone: evening.timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(now))
    : now.getHours() * 60 + now.getMinutes();
  const start = (minutes(evening.from) - leadMinutes + day) % day;
  const end = minutes(evening.to);
  return start <= end ? t >= start && t < end : t >= start || t < end;
}

// An observation is usable while recent and not an error or denial. Its reset is optional.
export function quotaObservationFresh(reading, window, now = new Date()) {
  const age = now.getTime() - Date.parse(reading?.observedAt);
  return !reading?.error && !reading?.denied && Number.isFinite(reading?.[`${window}Pct`]) &&
    age >= 0 && age <= QUOTA_MAX_AGE_MS;
}

// Still describes the current window: fresh, and either no reset was reported or the reset is ahead.
export function quotaWindowCurrent(reading, window, now = new Date()) {
  const reset = reading?.[`${window}ResetsAt`];
  return quotaObservationFresh(reading, window, now) && (reset === undefined || Date.parse(reset) > now.getTime());
}

// A reset is a deadline for an observation, never evidence of a new quota.
export function quotaWindowFresh(reading, window, now = new Date()) {
  return quotaObservationFresh(reading, window, now) && Date.parse(reading?.[`${window}ResetsAt`]) > now.getTime();
}

export function weeklyPace(pace, reading, now = new Date()) {
  const from = Date.parse(pace?.from), reset = Date.parse(reading?.weeklyResetsAt);
  const target = pace?.targetPct ?? 100, slack = pace?.slackPct;
  if (!quotaWindowFresh(reading, "weekly", now) || !Number.isFinite(from) ||
      ![pace?.fromPct, target, slack].every(Number.isFinite) || pace.fromPct < 0 ||
      pace.fromPct > target || target > 100 || slack < 0 || from > now.getTime()) return null;
  const start = reset - 7 * 24 * 60 * 60 * 1000;
  const anchor = from >= start ? from : start;
  const anchorPct = from >= start ? pace.fromPct : 0;
  if (anchor >= reset || now.getTime() < anchor) return null;
  return { allowedPct: anchorPct + (target - anchorPct) * (now.getTime() - anchor) / (reset - anchor),
    targetPct: target, slackPct: slack, usedPct: reading.weeklyPct };
}

// The weekly reading that governs new Codex work. Fresh readings that disagree about the
// current window are resolved conservatively to the highest use, unless a fresh reading
// with a later known reset proves a new window. Expired windows never count.
export function currentWeeklyReading(readings, now = new Date()) {
  const current = readings.filter((reading) => quotaWindowCurrent(reading, "weekly", now));
  const superseded = (reading) => current.some((other) =>
    Date.parse(other.weeklyResetsAt) > Date.parse(reading.weeklyResetsAt));
  return current.filter((reading) => !superseded(reading))
    .reduce((max, reading) => (!max || reading.weeklyPct > max.weeklyPct ? reading : max), null);
}

export function effectiveWeeklyReserve({ family, instance, policy = {}, config = {} }) {
  return family === "claude" ? policy.minFreeWeeklyPct ?? 0 : (instance && instance === config.temporaryCodexPlus?.proInstance) ? 10
    : policy.minFreeWeeklyPct ?? DEFAULT_MIN_FREE_WEEKLY_PCT;
}

// Returns why an instance must not get new work, or null when it may.
export function checkPolicy({ instance, family, model = "", config = {}, usage = {}, now = new Date() }) {
  const accountId = accountForInstance(instance, family, config);
  if (family === "codex" && (PROTECTED_INSTANCES.has(instance) || PROTECTED_ACCOUNTS.has(accountId)))
    return `${instance}: защищённый аккаунт недоступен без контроля активного прогона`;
  const policy = (accountId && config.accounts?.[accountId]) || {};
  const name = policy.label ?? accountId ?? instance;
  const accountReading = usage.accounts?.find((a) => a.id === accountId);
  const route = config.temporaryCodexPlus;
  const isDima = family === "codex" && route?.plusInstance === instance;
  const isBogdan = family === "codex" && route?.bogdanInstance === instance;
  let reading = accountReading;
  if (isDima || isBogdan) {
    const proAccount = accountForInstance(route.proInstance, family, config);
    const otherPlus = accountForInstance(isDima ? route.bogdanInstance : route.plusInstance, family, config);
    const confirmed = isDima ? route.accessConfirmed === true && now.getTime() < PLUS_PERMISSION_END : route.bogdanAccessConfirmed === true;
    if (policy.blocked || !confirmed || !accountId || !proAccount || proAccount === accountId || otherPlus === accountId)
      return `${name}: нет действующего подтверждения доступа к Plus`;
    reading = usage.codexQuotaReads?.[instance];
    const age = now.getTime() - Date.parse(reading?.observedAt);
    if (reading?.quotaSource !== CODEX_READ_SOURCE || reading.error || reading.denied || reading.plan !== "plus" ||
        !(age >= 0 && age <= QUOTA_MAX_AGE_MS) ||
        !["weekly", "fiveHour"].every((window) => Number.isFinite(reading[`${window}Pct`]) &&
          Date.parse(reading[`${window}ResetsAt`]) > now.getTime()))
      return `${name}: резерв Plus не подтверждён свежим чтением`;
    if (isBogdan) {
      const { minFreeFiveHourPct, minFreeWeeklyPct } = BOGDAN_RESERVES;
      if (reading.fiveHourPct >= 100 - minFreeFiveHourPct) return `${name}: резерв ${minFreeFiveHourPct}% окна 5 ч`;
      if (reading.weeklyPct >= 100 - minFreeWeeklyPct) return `${name}: недельный резерв ${minFreeWeeklyPct}%`;
      return null;
    }
  } else {
    if (policy.blocked) return `${name}: аккаунт не используется по правилу владельца`;
    // Owner lifted the Plus restriction on 2026-12-13 (config.codexPlusOpen): Plus accounts are used
    // like any other account, limited only by their weekly/5h reserves.
    if (family === "codex" && config.codexPlusOpen !== true) {
      const direct = usage.codexQuotaReads?.[instance];
      const plan = direct?.plan ?? usage.codexInstanceQuotas?.[instance]?.plan ?? accountReading?.plan;
      const plusAccounts = [route?.plusInstance, route?.bogdanInstance].filter(Boolean)
        .map((id) => accountForInstance(id, family, config));
      const knownPro = isProPlan(plan) || (plan == null && instance === route?.proInstance);
      if (!accountId || plusAccounts.includes(accountId) || !knownPro ||
          direct?.denied || (config.codexQuotaBindings?.[instance] && (!direct || direct.error)))
        return `${name}: аккаунт не используется по правилу владельца`;
    }
  }
  if (!reading) return null;
  const minFree = isDima ? Math.max(20, policy.minFreeWeeklyPct ?? 0)
    : effectiveWeeklyReserve({ family, instance, policy, config });
  // The stored hold was resolved when the accounts were collected; re-check it at this moment.
  const held = family === "codex" && !isDima && !isBogdan && "weeklyHold" in accountReading
    ? accountReading.weeklyHold : family === "codex" ? currentWeeklyReading([reading], now) : null;
  const weekly = family === "codex" ? (held && quotaWindowCurrent(held, "weekly", now) ? held : null)
    : quotaWindowFresh(reading, "weekly", now) ? reading : null;
  if (weekly && weekly.weeklyPct >= 100 - minFree) return `${name}: неделя ${weekly.weeklyPct}%, резерв ${minFree}%`;
  if (/fable/i.test(model) && quotaWindowFresh(reading, "fableWeekly", now)) {
    const cap = policy.fableMaxWeeklyPct ?? DEFAULT_FABLE_MAX_WEEKLY_PCT;
    const resets = reading.fableWeeklyResetsAt && Date.parse(reading.fableWeeklyResetsAt) <= now.getTime();
    if (!resets && reading.fableWeeklyPct >= cap) return `${name}: Fable ${reading.fableWeeklyPct}% недели, потолок ${cap}%`;
  }
  if (quotaWindowFresh(reading, "fiveHour", now) && reading.fiveHourPct >= 100 &&
      !(Date.parse(reading.fiveHourResetsAt) <= now.getTime()))
    return `${name}: 5-часовой лимит исчерпан`;
  const ev = isDima ? DIMA_NIGHT : policy.evening;
  if (ev && quotaWindowFresh(reading, "fiveHour", now) && inEveningGuard(ev, now, isDima ? 0 : 300)) {
    const resets = reading.fiveHourResetsAt && Date.parse(reading.fiveHourResetsAt) <= now.getTime();
    if (!resets && reading.fiveHourPct >= 100 - ev.minFreeFiveHourPct)
      return `${name}: 5 ч ${reading.fiveHourPct}%, вечерний резерв ${ev.minFreeFiveHourPct}%`;
  }
  return null;
}
