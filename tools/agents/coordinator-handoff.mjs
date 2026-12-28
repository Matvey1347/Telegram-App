// Development-only: makes an oversized coordinator thread hand off (#9874).
// delegate.mjs refuses to start executors from such a thread, but the thread can
// go on working at 300k tokens or launch through T3 tools, and every request
// re-reads that context. The dispatcher therefore tells it to move to a new
// thread. Only live threads are told: waking an idle one would cost a full read.
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

export const REPEAT_MS = 4 * 3600_000;
const LIVE = ["running", "starting", "waiting"];
const EXECUTOR = /^(?:R|V)\d+\b/;
const k = (n) => `${Math.round(n / 1000)}k`;

export const HANDOFF_MESSAGE = (context, limit) =>
  `Передача от диспетчера: контекст этого треда ${k(context)} > ${k(limit)}, каждый запрос перечитывает его целиком. ` +
  "Закончи начатый шаг, новую работу здесь не бери. По скиллу handoff запиши передачу " +
  "(главный координатор: docs/agents/COORDINATOR_HANDOFF.md; остальные: файл в ~/.config/nexeloq-agents/briefs/), " +
  "без секретов; создай новый тред с тем же названием (t3_thread_launch), первым сообщением дай путь к файлу. " +
  "Затем t3_thread_organize: если этот тред закреплён, новому action \"pin\"; главный координатор записывает id нового треда в " +
  "~/.config/nexeloq-agents/coordinator-thread (туда бот владельца шлёт ответы); этому треду action \"unpin\" и action \"settle\". Правило: docs/agents/MULTI_AGENT.md, лимит контекста координатора.";

// The provider session each T3 thread is using now: Map session id -> thread id.
// A worktree is not enough: finished and live threads can share one. This reads
// T3's own database, read-only; when it is unreadable nobody is told.
export function activeSessions(file = join(homedir(), ".t3", "userdata", "statev2.sqlite")) {
  const sql = `SELECT t.thread_id AS thread, json_extract(p.payload_json, '$.nativeThreadRef.nativeId') AS session
    FROM orchestration_v2_projection_threads t
    JOIN orchestration_v2_projection_provider_threads p ON p.provider_thread_id = t.active_provider_thread_id`;
  // The sqlite3 command, not node:sqlite: the repository still supports Node 20.
  const out = execFileSync("sqlite3", ["-readonly", "-json", file, sql], { encoding: "utf8", maxBuffer: 64 << 20, timeout: 20_000 });
  return new Map(JSON.parse(out || "[]").filter((r) => r.session).map((r) => [r.session, r.thread]));
}

// threads: `t3 thread list` rows. overLimit(): coordinator sessions over the
// limit ({ session, context, limit }). sessions(): see activeSessions. Marks each request
// in `state` and returns one label per request. Never throws: the dispatcher goes
// on to launch tasks whatever fails here.
export function requestHandoffs({ threads, state, overLimit, sessions = activeSessions, send, save, now = Date.now(), dryRun = false, warn = console.error }) {
  const asked = [];
  const due = new Map(threads.filter((t) => !t.settledAt && LIVE.includes(t.status) && !EXECUTOR.test(t.title)
    && now - (state[`handoff:${t.threadId}`] ?? 0) >= REPEAT_MS).map((t) => [t.threadId, t]));
  if (!due.size) return asked;
  try {
    const threadOf = sessions();
    for (const { session, context, limit } of overLimit()) {
      const t = due.get(threadOf.get(session));
      if (!t) continue;
      if (!dryRun && !ask(t, context, limit)) continue;
      asked.push(`${t.title.slice(0, 40)} ${k(context)}`);
    }
  } catch (e) { warn(`handoff: ${String(e.message).slice(0, 120)}`); }
  return asked;

  // Saved before sending: a request that cannot be remembered would be repeated on every tick.
  function ask(t, context, limit) {
    const key = `handoff:${t.threadId}`;
    const before = state[key];
    try {
      state[key] = now;
      save(state);
      send(t.threadId, HANDOFF_MESSAGE(context, limit));
      return true;
    } catch (e) {
      if (before === undefined) delete state[key]; else state[key] = before;
      warn(`handoff ${t.threadId} failed: ${String(e.message).slice(0, 120)}`);
      return false;
    }
  }
}
