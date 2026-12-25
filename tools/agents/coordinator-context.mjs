// Development-only: hard context limit for coordinator threads (R103 item 3).
// A coordinator thread whose latest prompt exceeds the limit must write
// COORDINATOR_HANDOFF.md and continue in a fresh thread; delegate.mjs refuses
// to start executors from it until then. Never runs in production.
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { claudeSessions, classifyCwd, codexSessions, DELEGATED_PROMPT } from "./usage-collect.mjs";

// Tokens a coordinator may add to its start (`start` in usage-collect.mjs: about
// 85k once the tool list has arrived). A move costs a new start and a written
// handoff, so the cheapest limit is far above the start: a model of the price per
// request puts it near 250k (#10000). A smaller one sent threads in circles (#9874).
export const COORDINATOR_CONTEXT_GROWTH = 165_000;
export const COORDINATOR_CONTEXT_CEILING = 250_000; // whatever the start was
export const COORDINATOR_CONTEXT_LIMIT = 100_000; // the whole prompt, when the start is unknown
const DAY_MS = 24 * 3600 * 1000;
// Tiers that start new executor work. Reviews, quick searches and critical
// (publication, money) launches are never held.
const HELD_TIERS = new Set(["standard", "complex"]);

// The largest allowed last prompt for a session that started at `start` tokens.
// An unknown start leaves the plain limit.
export const contextLimit = (start) =>
  start > 0 ? Math.min(start + COORDINATOR_CONTEXT_GROWTH, COORDINATOR_CONTEXT_CEILING) : COORDINATOR_CONTEXT_LIMIT;

const k = (n) => `${Math.round(n / 1000)}k`;

// `limit`, when given, replaces the per-session one. Spend rows (claudeSessions output) -> coordinator sessions over the limit,
// active within `activeMs`; the largest context first.
export function overLimitCoordinators(spend, { limit: fixed, now = Date.now(), activeMs = DAY_MS } = {}) {
  const out = [];
  for (const s of spend) {
    if (s.latestContext === false) continue;
    const limit = fixed ?? contextLimit(s.start);
    if (!s.context || s.context <= limit) continue;
    const at = s.contextAt ?? s.at;
    if (!Number.isFinite(Date.parse(at)) || now - Date.parse(at) > activeMs) continue;
    if (classifyCwd(s.cwd, { prompt: s.prompt }).role !== "coordination") continue;
    out.push({ session: s.session, cwd: s.cwd, model: s.model, context: s.context, limit, at });
  }
  return out.sort((a, b) => b.context - a.context);
}

export function contextLine(over) {
  if (!over.length) return `Контекст координатора в норме (лимит: старт треда + ${k(COORDINATOR_CONTEXT_GROWTH)}, не выше ${k(COORDINATOR_CONTEXT_CEILING)} токенов).`;
  const top = over[0];
  return `Контекст координатора ${k(top.context)} > ${k(top.limit)}: передача по скиллу handoff в docs/agents/COORDINATOR_HANDOFF.md и новый тред (${over.length}).`;
}

export function coordinatorContext({ projectsDir, sessionsDir = join(homedir(), ".codex", "sessions"), limit, now = Date.now() }) {
  const spend = [...claudeSessions(projectsDir, now - DAY_MS), ...codexSessions(sessionsDir, now - DAY_MS).spend];
  const over = overLimitCoordinators(spend, { limit, now });
  return { over, line: contextLine(over) };
}

const CALLER_ENV = ["CODEX_THREAD_ID", "CLAUDE_CODE_SESSION_ID"];

// The dispatcher's launches belong to no session, even when an oversized
// coordinator started it by hand.
export function withoutCaller(env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !CALLER_ENV.includes(key)));
}

// The session running this command, found by the id Codex or Claude Code puts
// into its shell environment (a nested Codex inherits the Claude one).
function callerSession(env, home) {
  const thread = env.CODEX_THREAD_ID;
  if (thread) {
    const dir = join(env.CODEX_HOME ?? join(home, ".codex"), "sessions");
    return codexSessions(dir, 0, { match: (p) => p.endsWith(`-${thread}.jsonl`) }).spend[0];
  }
  const session = env.CLAUDE_CODE_SESSION_ID;
  if (!session) return undefined;
  const dir = join(env.CLAUDE_CONFIG_DIR ?? join(home, ".claude"), "projects");
  return claudeSessions(dir, 0, { match: (p) => basename(p) === `${session}.jsonl` })
    .find((s) => s.latestContext !== false);
}

// Why `delegate.mjs run` must not start this launch, or null. A caller whose
// session cannot be read (the dispatcher, a plain shell) is never held.
export function handoffBlock({ tier, env = process.env, home = homedir() }) {
  if (!HELD_TIERS.has(tier)) return null;
  const session = callerSession(env, home);
  // A T3 delegation is not a coordinator, even in the shared checkout.
  if (!session || DELEGATED_PROMPT.test(session.prompt)) return null;
  const [over] = overLimitCoordinators([session], { activeMs: Infinity });
  if (!over) return null;
  return `Контекст координатора ${k(over.context)} > ${k(over.limit)}: из этого треда исполнители не запускаются. `
    + "Перепиши docs/agents/COORDINATOR_HANDOFF.md по скиллу handoff, создай новый тред (t3_thread_launch) и запусти из него. "
    + "Review, quick и critical запуски не останавливаются.";
}
