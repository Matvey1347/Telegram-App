// Development-only: makes an oversized coordinator thread hand off (#9874).
// delegate.mjs refuses to start executors from such a thread, but the thread can
// go on working at 300k tokens or launch through T3 tools, and every request
// re-reads that context. The dispatcher therefore tells it to move to a new
// thread. Only live threads are told: waking an idle one would cost a full read.
import { COORDINATOR_CONTEXT_LIMIT } from "./coordinator-context.mjs";

export const REPEAT_MS = 4 * 3600_000;
const LIVE = ["running", "starting", "waiting"];
const EXECUTOR = /^(?:R|V)\d+\b/;
const k = (n) => `${Math.round(n / 1000)}k`;

export const HANDOFF_MESSAGE = (context, limit = COORDINATOR_CONTEXT_LIMIT) =>
  `Передача от диспетчера: контекст этого треда ${k(context)} > ${k(limit)}, каждый запрос перечитывает его целиком. ` +
  "Закончи начатый шаг, новую работу здесь не бери. По скиллу handoff запиши передачу " +
  "(главный координатор: docs/agents/COORDINATOR_HANDOFF.md; остальные: файл в ~/.config/nexeloq-agents/briefs/), " +
  "без секретов; создай новый тред с тем же названием (t3_thread_launch), первым сообщением дай путь к файлу, " +
  "перенеси закрепление и заверши этот тред (t3_thread_organize settle). Правило: docs/agents/MULTI_AGENT.md, лимит контекста координатора.";

// threads: `t3 thread list` rows. overLimit(): coordinator sessions over the
// limit ({ cwd, context }). worktreeOf(id): the thread's worktree, which is the
// session's cwd. Marks each request in `state`; returns one label per request.
export function requestHandoffs({ threads, state, overLimit, worktreeOf, send, now = Date.now(), dryRun = false }) {
  const live = threads.filter((t) => !t.settledAt && LIVE.includes(t.status) && !EXECUTOR.test(t.title));
  if (!live.some((t) => now - (state[`handoff:${t.threadId}`] ?? 0) >= REPEAT_MS)) return [];
  const contexts = new Map();
  for (const s of overLimit()) {
    const known = contexts.get(s.cwd);
    if (!known || Date.parse(s.at) > Date.parse(known.at)) contexts.set(s.cwd, s);
  }
  if (!contexts.size) return [];
  const byWorktree = new Map();
  for (const t of live) {
    try {
      const cwd = worktreeOf(t.threadId);
      if (contexts.has(cwd)) byWorktree.set(cwd, [...(byWorktree.get(cwd) ?? []), t]);
    } catch (e) { console.error(`handoff: thread ${t.threadId} unreadable (${String(e.message).slice(0, 80)})`); }
  }
  const asked = [];
  for (const [cwd, [t, ...others]] of byWorktree) {
    // Several live threads share the worktree: the session's owner is unknown.
    if (others.length) continue;
    const key = `handoff:${t.threadId}`;
    if (now - (state[key] ?? 0) < REPEAT_MS) continue;
    const { context } = contexts.get(cwd);
    if (!dryRun) {
      try { send(t.threadId, HANDOFF_MESSAGE(context)); } catch (e) {
        console.error(`handoff ${t.threadId} failed: ${String(e.message).slice(0, 120)}`);
        continue;
      }
      state[key] = now;
    }
    asked.push(`${t.title.slice(0, 40)} ${k(context)}`);
  }
  return asked;
}
