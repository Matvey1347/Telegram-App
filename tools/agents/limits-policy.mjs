import { CODEX_READ_SOURCE, isProPlan, QUOTA_MAX_AGE_MS } from "./codex-quota-read.mjs";

// Development-only: the owner's rules for which subscription account an agent
// may start work on. Machine-local policy lives in
// ~/.config/nexeloq-agents/config.json ("accounts", "codexInstanceAccounts");
// percentages come from usage-collect.mjs. Rules: docs/agents/PROGRESS_AND_USAGE.md.

// Default for accounts without an owner-specific reserve.
export const DEFAULT_MIN_FREE_WEEKLY_PCT = 10;
// Fable may use at most half of the Max weekly limit; we stop a little earlier.
export const DEFAULT_FABLE_MAX_WEEKLY_PCT = 45;
// Owner 2026-12-27: Bogdan's and Dima's Codex keep at least 30% of the 5-hour and
// of the weekly window free. A run is started only well below that line, so that the
// reading lag and the run's own burn fit, and is interrupted shortly before it.
export const OWNER_RESERVE = { weeklyPct: 30, fiveHourPct: 30 };
export const START_MARGIN = { weeklyPct: 10, fiveHourPct: 20 }; // start: week <= 60, 5h <= 50 used
export const STOP_MARGIN = 5; // interrupt at 65 used
export const LIVE_READ_MAX_AGE_MS = 2 * 60_000;
export const GUARD_MAX_AGE_MS = 150_000; // one pass is 60 s; a dead writer is refused at once
const PROTECTED_INSTANCES = new Set(["codex_2", "codex_4"]);
const PROTECTED_ACCOUNTS = new Set(["d8b71154-7cd1-4bf7-8975-0e7b7dab0f46", "ad6ed4dc-edbf-4d62-8ac1-37ff9dfd0f70"]);

export function isProtected(instance, accountId, config = {}) {
  return PROTECTED_INSTANCES.has(instance) || PROTECTED_ACCOUNTS.has(accountId) ||
    Boolean(config.accounts?.[accountId]?.ownerReserve);
}

// Config may raise the reserve, never lower it.
export function ownerReserveFor(accountId, config = {}) {
  const own = config.accounts?.[accountId]?.ownerReserve ?? {};
  const atLeast = (key) => Math.max(OWNER_RESERVE[key], Number.isFinite(own[key]) ? own[key] : 0);
  return { weeklyPct: atLeast("weeklyPct"), fiveHourPct: atLeast("fiveHourPct") };
}

// Both windows, read from the provider itself moments ago.
export function liveQuota(reading, now = new Date()) {
  const age = now.getTime() - Date.parse(reading?.observedAt);
  return reading?.quotaSource === CODEX_READ_SOURCE && !reading.error && !reading.denied &&
    age >= -5000 && age <= LIVE_READ_MAX_AGE_MS &&
    ["weekly", "fiveHour"].every((window) => Number.isFinite(reading[`${window}Pct`]) &&
      Date.parse(reading[`${window}ResetsAt`]) > now.getTime());
}

export function liveWeeklyQuota(reading, now = new Date()) {
  const age = now.getTime() - Date.parse(reading?.observedAt);
  const reset = reading?.weeklyResetsAt;
  return reading?.quotaSource === CODEX_READ_SOURCE && !reading.error && !reading.denied &&
    age >= -5000 && age <= LIVE_READ_MAX_AGE_MS && Number.isFinite(reading.weeklyPct) &&
    (reset === undefined || Date.parse(reset) > now.getTime());
}

function protectedVerdict({ name, instance, accountId, config, usage, now }) {
  if (!accountId) return `${name}: профиль не сопоставлен с аккаунтом`;
  const guard = usage.quotaGuard;
  if (guard?.canInterrupt !== true || !(now.getTime() - Date.parse(guard.at) <= GUARD_MAX_AGE_MS))
    return `${name}: сторож квот не работает`;
  const reading = usage.codexQuotaReads?.[instance];
  if (!liveQuota(reading, now)) return `${name}: нет свежего живого чтения обоих окон`;
  const reserve = ownerReserveFor(accountId, config);
  for (const [window, label] of [["fiveHour", "5 ч"], ["weekly", "неделя"]]) {
    const max = 100 - reserve[`${window}Pct`] - START_MARGIN[`${window}Pct`];
    if (reading[`${window}Pct`] > max)
      return `${name}: ${label} ${reading[`${window}Pct`]}% израсходовано, новый прогон только до ${max}%`;
  }
  return null;
}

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

export function effectiveWeeklyReserve({ family, instance, policy = {}, config = {}, plan }) {
  if (family === "claude") return policy.minFreeWeeklyPct ?? 0;
  const accountId = config.codexInstanceAccounts?.[instance];
  const protectedAccount = isProtected(instance, accountId, config) || Object.entries(config.codexInstanceAccounts ?? {})
    .some(([id, account]) => accountId && account === accountId && isProtected(id, accountId, config));
  if (!protectedAccount && isProPlan(plan) && policy.minFreeWeeklyPct === 0) return 0;
  const minimum = plan !== "plus" || (instance && instance === config.temporaryCodexPlus?.proInstance) ? 15 : DEFAULT_MIN_FREE_WEEKLY_PCT;
  return Math.max(minimum, policy.minFreeWeeklyPct ?? 0);
}

// Returns why an instance must not get new work, or null when it may.
export function checkPolicy({ instance, family, model = "", config = {}, usage = {}, now = new Date() }) {
  const accountId = accountForInstance(instance, family, config);
  const policy = (accountId && config.accounts?.[accountId]) || {};
  const name = policy.label ?? accountId ?? instance;
  if (family === "codex") {
    if (!accountId && Object.keys(config.codexInstanceAccounts ?? {}).length)
      return `${name}: профиль не сопоставлен с аккаунтом, не используется`;
    if (isProtected(instance, accountId, config))
      return policy.blocked ? `${name}: аккаунт не используется по правилу владельца`
        : protectedVerdict({ name, instance, accountId, config, usage, now });
  }
  const reading = usage.accounts?.find((a) => a.id === accountId);
  const route = config.temporaryCodexPlus;
  if (policy.blocked) return `${name}: аккаунт не используется по правилу владельца`;
  const direct = usage.codexQuotaReads?.[instance];
  if (family === "codex" && (direct?.denied || (config.codexQuotaBindings?.[instance] && direct?.error)))
    return `${name}: живое чтение квоты недоступно`;
  // Owner lifted the Plus restriction on 2026-12-13 (config.codexPlusOpen): Plus accounts are used
  // like any other account, limited only by their weekly/5h reserves.
  if (family === "codex" && config.codexPlusOpen !== true) {
    const plan = direct?.plan ?? usage.codexInstanceQuotas?.[instance]?.plan ?? reading?.plan;
    const knownPro = isProPlan(plan) || (plan == null && instance === route?.proInstance);
    if (!accountId || !knownPro || direct?.denied || (config.codexQuotaBindings?.[instance] && (!direct || direct.error)))
      return `${name}: аккаунт не используется по правилу владельца`;
  }
  const plan = usage.codexQuotaReads?.[instance]?.plan ?? reading?.plan;
  // An unidentified plan may be Pro, so it must not bypass its reserve.
  const pro = family === "codex" && (plan !== "plus" || instance === route?.proInstance);
  const minFree = effectiveWeeklyReserve({ family, instance, policy, config, plan });
  // The stored hold was resolved when the accounts were collected; re-check it at this moment.
  const held = family === "codex" && reading && "weeklyHold" in reading
    ? reading.weeklyHold : family === "codex" ? currentWeeklyReading([reading], now) : null;
  const weekly = family === "codex" ? (held && quotaWindowCurrent(held, "weekly", now) ? held : null)
    : quotaWindowFresh(reading, "weekly", now) ? reading : null;
  if (pro && !weekly) return `${name}: нет свежих данных недельной квоты`;
  if (!reading) return null;
  // Codex runs in parallel and keeps spending: stop one point before the reserve.
  if (weekly && weekly.weeklyPct >= 100 - minFree - (family === "codex" && minFree > 0 ? 1 : 0)) return `${name}: неделя ${weekly.weeklyPct}%, резерв ${minFree}%`;
  if (/fable/i.test(model) && quotaWindowFresh(reading, "fableWeekly", now)) {
    const cap = policy.fableMaxWeeklyPct ?? DEFAULT_FABLE_MAX_WEEKLY_PCT;
    const resets = reading.fableWeeklyResetsAt && Date.parse(reading.fableWeeklyResetsAt) <= now.getTime();
    if (!resets && reading.fableWeeklyPct >= cap) return `${name}: Fable ${reading.fableWeeklyPct}% недели, потолок ${cap}%`;
  }
  if (quotaWindowFresh(reading, "fiveHour", now) && reading.fiveHourPct >= 100 &&
      !(Date.parse(reading.fiveHourResetsAt) <= now.getTime()))
    return `${name}: 5-часовой лимит исчерпан`;
  const ev = policy.evening;
  if (ev && quotaWindowFresh(reading, "fiveHour", now) && inEveningGuard(ev, now)) {
    const resets = reading.fiveHourResetsAt && Date.parse(reading.fiveHourResetsAt) <= now.getTime();
    if (!resets && reading.fiveHourPct >= 100 - ev.minFreeFiveHourPct)
      return `${name}: 5 ч ${reading.fiveHourPct}%, вечерний резерв ${ev.minFreeFiveHourPct}%`;
  }
  return null;
}
