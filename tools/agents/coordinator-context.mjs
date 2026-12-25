// Development-only: hard context limit for coordinator threads (R103 item 3).
// A coordinator thread whose latest prompt exceeds the limit must write
// COORDINATOR_HANDOFF.md and continue in a fresh thread; delegate.mjs refuses
// to start executors from it until then. Never runs in production.
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { claudeSessions, classifyCwd, codexSessions, DELEGATED_PROMPT } from "./usage-collect.mjs";

export const COORDINATOR_CONTEXT_LIMIT = 100_000; // tokens in the last prompt
const DAY_MS = 24 * 3600 * 1000;
// Tiers that start new executor work. Reviews, quick searches and critical
// (publication, money) launches are never held.
const HELD_TIERS = new Set(["standard", "complex"]);

// Spend rows (claudeSessions output) -> coordinator sessions over the limit,
// active within `activeMs`; the largest context first.
export function overLimitCoordinators(spend, { limit = COORDINATOR_CONTEXT_LIMIT, now = Date.now(), activeMs = DAY_MS } = {}) {
  const out = [];
  for (const s of spend) {
    if (s.latestContext === false) continue;
    if (!s.context || s.context <= limit) continue;
    const at = s.contextAt ?? s.at;
    if (!Number.isFinite(Date.parse(at)) || now - Date.parse(at) > activeMs) continue;
    if (classifyCwd(s.cwd, { prompt: s.prompt }).role !== "coordination") continue;
    out.push({ session: s.session, cwd: s.cwd, model: s.model, context: s.context, at });
  }
  return out.sort((a, b) => b.context - a.context);
}

export function contextLine(over, limit = COORDINATOR_CONTEXT_LIMIT) {
  if (!over.length) return `Контекст координатора в норме (лимит ${Math.round(limit / 1000)}k токенов).`;
  const top = over[0];
  return `Контекст координатора ${Math.round(top.context / 1000)}k > ${Math.round(limit / 1000)}k: передача по скиллу handoff в docs/agents/COORDINATOR_HANDOFF.md и новый тред (${over.length}).`;
}

export function coordinatorContext({ projectsDir, sessionsDir = join(homedir(), ".codex", "sessions"), limit, now = Date.now() }) {
  const spend = [...claudeSessions(projectsDir, now - DAY_MS), ...codexSessions(sessionsDir, now - DAY_MS).spend];
  const over = overLimitCoordinators(spend, { limit, now });
  return { over, line: contextLine(over, limit) };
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
export function handoffBlock({ tier, env = process.env, home = homedir(), limit = COORDINATOR_CONTEXT_LIMIT }) {
  if (!HELD_TIERS.has(tier)) return null;
  const session = callerSession(env, home);
  // A T3 delegation is not a coordinator, even in the shared checkout.
  if (!session || DELEGATED_PROMPT.test(session.prompt)) return null;
  const [over] = overLimitCoordinators([session], { limit, activeMs: Infinity });
  if (!over) return null;
  return `Контекст координатора ${Math.round(over.context / 1000)}k > ${Math.round(limit / 1000)}k: из этого треда исполнители не запускаются. `
    + "Перепиши docs/agents/COORDINATOR_HANDOFF.md по скиллу handoff, создай новый тред (t3_thread_launch) и запусти из него. "
    + "Review, quick и critical запуски не останавливаются.";
}
