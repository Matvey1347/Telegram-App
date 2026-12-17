// Development-only: hard context limit for coordinator threads (R103 item 3).
// A coordinator thread whose latest prompt exceeds the limit must write
// COORDINATOR_HANDOFF.md and ask for a fresh thread. Never runs in production.
import { homedir } from "node:os";
import { join } from "node:path";
import { claudeSessions, classifyCwd, codexSessions } from "./usage-collect.mjs";

export const COORDINATOR_CONTEXT_LIMIT = 100_000; // tokens in the last prompt
const DAY_MS = 24 * 3600 * 1000;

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
    out.push({ cwd: s.cwd, model: s.model, context: s.context, at });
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
