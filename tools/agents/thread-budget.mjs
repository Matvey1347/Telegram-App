// Development-only: time budget for executor threads started by the
// dispatcher. A thread that has run longer than maxAgeMs and shows no progress
// in the last idleMs is stopped. Progress means a linked PR was pushed, merged
// or reviewed (PR updated_at), or a linked open PR is still waiting for CI.
// Threads that keep producing PRs (like a multi-PR task) are never stopped.
export const BUDGET = { maxAgeMs: 90 * 60_000, idleMs: 45 * 60_000 };
const ACTIVE = ["running", "starting", "waiting"];
const EXECUTOR = /^(?:R|V)\d+\b/;

// threads: [{ id, title, status, createdAt, prs: [number] }]
// prs: Map number -> { updatedAt, mergedAt, ciPending }
export function staleThreads({ threads, prs, now = Date.now(), budget = BUDGET }) {
  const out = [];
  for (const t of threads) {
    if (!ACTIVE.includes(t.status) || !EXECUTOR.test(t.title)) continue;
    const started = Date.parse(t.createdAt);
    if (now - started <= budget.maxAgeMs) continue;
    const linked = (t.prs ?? []).map((n) => prs.get(n)).filter(Boolean);
    if (linked.some((p) => p.ciPending)) continue;
    const last = Math.max(started, ...linked.flatMap((p) => [Date.parse(p.updatedAt) || 0, Date.parse(p.mergedAt) || 0]));
    if (now - last > budget.idleMs) out.push({ ...t, idleMin: Math.round((now - last) / 60_000) });
  }
  return out;
}

export const STOP_MESSAGE = (idleMin) =>
  `Стоп от диспетчера: тред идёт дольше 90 минут и ${idleMin} мин без нового коммита, мержа или CI. ` +
  "Закончи ход: если есть открытый PR, напиши в нём комментарий, что сделано и что осталось; " +
  "не открывай новые PR. Затем пометь тред завершённым (t3_thread_organize settle). Задачу продолжит один finish-запуск позже.";
