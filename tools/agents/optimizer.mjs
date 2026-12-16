#!/usr/bin/env node
// Development-only: wakes the «Оптимизатор» T3 thread with a compact report so
// it can keep token spend and the dev flow lean. No model calls here; runs
// hourly from LaunchAgent com.nexeloq.optimizer. The thread starts on Codex
// (delegate.mjs order), in a worktree named optimizer-*, so its own spend is a
// separate "optimizer" line in usage-state. A settled or failed thread (after
// its handoff at ~100k context) is replaced by a fresh one on the next run.
// Usage: optimizer.mjs [--dry-run]
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { costRatio } from "./cost-ratio.mjs";
import { prTaskId } from "./dispatch.mjs";

const PROJECT = "f4c3cccd-2e33-4f32-9d94-b3a3b71bc7d1";
const DIR = join(homedir(), ".config", "nexeloq-agents");
const STATE = join(DIR, "optimizer.json");
export const QUIET_MS = 6 * 3600_000; // heartbeat when nothing is wrong
export const LIMIT_TICKS_MIN = 6; // of the last 12 ticks; a couple of limit ticks is routine
export const RATIO_MOVE_PP = 5; // a standing breach is re-sent only when it moves this much

// Concrete steps that bring coordination to the limit: how many dollars to cut and from where.
export function coordinationSteps(usage, ratio) {
  const cut = Math.max(0, Math.round(ratio.coordUsd - (ratio.limitPct / 100) * ratio.devUsd));
  const [model, amount] = Object.entries(usage.coordination?.models ?? {}).sort((a, b) => b[1] - a[1])[0] ?? [];
  const top = model ? ` Больше всего у ${model} ($${Math.round(amount)}).` : "";
  return `Чтобы выйти на ${ratio.limitPct}%: убрать ~$${cut} координации при том же расходе на разработку.${top} Шаги: сверять CI по уведомлениям, не опрашивать; сводки и сбор статусов отдавать Haiku/Codex; координатору не читать историю тредов, брать отчёт progress.mjs cost.`;
}

// A thread is the live optimizer when it exists, is not settled and has not failed.
export const threadAlive = (t) => Boolean(t) && !t.settledAt && !["failed", "interrupted"].includes(t.status);

// The recorded thread, else any live thread already titled «Оптимизатор» (no duplicates after a lost state file).
export function pickThread(threads, threadId) {
  return threads.find((t) => t.threadId === threadId && threadAlive(t)) ?? threads.find((t) => t.title === "Оптимизатор" && threadAlive(t)) ?? null;
}

// Codex first (cheap); when that provider is down, start the thread on Claude rather than leave none (task 156).
export function launchThread(_text, run) {
  try { return run("codex"); } catch { return run("claude"); }
}

// A task is duplicated only when two of its open PRs share more than half of the changed files
// (of the smaller one); a PR whose base is another PR's head is a stack, not a duplicate.
export function duplicatePrGroups(prs) {
  const groups = {};
  for (const p of prs) { const id = prTaskId(p); if (id) (groups[id] ??= []).push(p); }
  const overlaps = (a, b) => {
    if (a.base === b.head || b.base === a.head) return false;
    const fa = new Set(a.files ?? []), fb = b.files ?? [];
    const size = Math.min(fa.size, new Set(fb).size);
    return size > 0 && fb.filter((f) => fa.has(f)).length / size > 0.5;
  };
  return Object.entries(groups).map(([id, g]) => [id, g.filter((a) => g.some((b) => b !== a && overlaps(a, b))).map((p) => p.number)]).filter(([, n]) => n.length > 1);
}

// Changed files only for tasks with several open PRs (saves API calls), all pages;
// a failed request leaves that PR without files (never a duplicate) and does not stop the report.
export const PR_FILES_CAP = 3000; // GitHub returns at most 3000 files per PR
export async function loadPrFiles(prs, get) {
  const perTask = {};
  for (const p of prs) { const id = prTaskId(p); if (id) (perTask[id] ??= []).push(p); }
  for (const p of Object.values(perTask).filter((g) => g.length > 1).flat()) {
    try {
      const files = [];
      for (let page = 1; ; page++) {
        const batch = await get(`/pulls/${p.number}/files?per_page=100&page=${page}`);
        files.push(...batch.map((f) => f.filename));
        if (batch.length < 100 || files.length >= PR_FILES_CAP) break;
      }
      if (files.length < PR_FILES_CAP) p.files = files; // at the cap the list is truncated: unknown, not a duplicate
    } catch { /* skipped: no files, no duplicate verdict */ }
  }
}

// Compact, model-free report: only numbers and short lines.
export function buildReport({ usage = {}, prs = [], ciQueued = 0, ciSuperseded = 0, dispatchLines = [], exhausted = {}, now = Date.now() }) {
  const ratio = costRatio(usage);
  const dupes = duplicatePrGroups(prs).map(([id, n]) => `#${id}: ${n.map((x) => `PR ${x}`).join(", ")}`);
  const ticks = dispatchLines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const stopped = ticks.flatMap((t) => t.stopped ?? []);
  const limitTicks = ticks.filter((t) => t.reason === "limits").length;
  const serviceDown = ticks.some((t) => t.optimizer === "down" || t.optimizer === "missing");
  const out = Object.entries(exhausted).filter(([, until]) => until > now).map(([id, until]) => `${id} до ${new Date(until).toISOString().slice(5, 16)}Z`);
  const lowWeekly = (usage.accounts ?? []).filter((a) => a.weeklyPct >= 90).map((a) => `${a.label} ${a.weeklyPct}%`);
  const lines = [ratio.line];
  if (ratio.exceeded) lines.push(coordinationSteps(usage, ratio));
  if (usage.optimizer?.usd) lines.push(`Сам оптимизатор: $${Math.round(usage.optimizer.usd)}.`);
  if (dupes.length) lines.push(`Дубли PR на задачу (больше половины файлов совпадает): ${dupes.join("; ")}.`);
  if (stopped.length) lines.push(`Диспетчер остановил треды без прогресса: ${stopped.join(", ")}.`);
  if (ciQueued > 10 || ciSuperseded) lines.push(`CI: в очереди ${ciQueued}, устаревших прогонов ${ciSuperseded}.`);
  if (serviceDown) lines.push("Служба оптимизатора не загружена (диспетчер не смог поднять).");
  if (limitTicks >= LIMIT_TICKS_MIN) lines.push(`Тиков без запуска из-за лимитов: ${limitTicks}.`);
  if (out.length || lowWeekly.length) lines.push(`Лимиты: ${[...out, ...lowWeekly].join(", ")}.`);
  // A standing ratio breach is not news every hour: it is sent when it moves (shouldSend).
  const actionable = dupes.length > 0 || stopped.length > 0 || ciQueued > 10 || ciSuperseded > 0 || limitTicks >= LIMIT_TICKS_MIN || serviceDown || out.length > 0 || lowWeekly.length > 0;
  return { actionable, exceeded: ratio.exceeded, ratioPct: ratio.ratioPct, text: lines.join("\n") };
}

export function shouldSend({ report, lastSentAt = 0, lastRatioPct = null, now = Date.now() }) {
  if (now - lastSentAt < 55 * 60_000) return false;
  const moved = report.exceeded && (lastRatioPct === null || Math.abs(report.ratioPct - lastRatioPct) >= RATIO_MOVE_PP);
  return report.actionable || moved || now - lastSentAt >= QUIET_MS;
}

export const BRIEF = `Ты «Оптимизатор» проекта Nexeloq, постоянный тред рядом с «Координатором». Если есть инструмент t3_thread_organize, закрепи (pin) этот тред.
Цель: держать расход токенов и флоу разработки оптимальными. Раз в час tools/agents/optimizer.mjs присылает короткий отчёт: доля координации (порог 25%), дубли PR, треды без прогресса, очередь CI, лимиты аккаунтов. Историю не перечитывай, работай только по последнему отчёту и docs/agents/OPTIMIZER.md.
Как действуешь: короткий ход (до 10 вызовов). Рутину и правки отдавай Codex через node tools/agents/delegate.mjs run (порядок аккаунтов Богдан, Дима, Pro уже в config.json), сам код не пиши. Трудный анализ или решение: отдельный тред Claude Opus через delegate.mjs run --tier critical, не в своём контексте. Каждая правка = маленький PR, мерж после зелёного CI и ревью другим провайдером, не в окне ±30 мин от публикаций. Выводы пиши в docs/agents/MODEL_LEARNINGS.md, пожелания владельца в OWNER_WISHES.md.
Нечего делать: ответь одной строкой «ок» и закончи ход. При ~100k токенов контекста: скилл handoff в docs/agents/OPTIMIZER_HANDOFF.md, затем t3_thread_organize settle; новый тред запустится сам. Секреты не печатать.`;

// `t3 thread list --json` is over 1 MB: the default maxBuffer made every run
// die with ENOBUFS before any thread was made (task 156).
export function sh(cmd, args, opts = {}) {
  const env = { ...process.env, PATH: `${homedir()}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH ?? ""}` };
  return execFileSync(cmd === "node" ? process.execPath : cmd, args, { env, encoding: "utf8", maxBuffer: 64 << 20, ...opts });
}

async function github(path) {
  const token = /^password=(.*)$/m.exec(sh("git", ["credential", "fill"], { input: "protocol=https\nhost=github.com\n\n" }))?.[1];
  const repo = /github\.com[/:]([^/]+\/[^/.]+)/.exec(sh("git", ["remote", "get-url", "origin"]))?.[1];
  const r = await fetch(`https://api.github.com/repos/${repo}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" } });
  if (!r.ok) throw new Error(`GitHub ${r.status}`);
  return r.json();
}

const read = (f, d) => { try { return JSON.parse(readFileSync(join(DIR, f), "utf8")); } catch { return d; } };

async function main(dryRun) {
  const usage = read("usage-state.json", {});
  const prs = (await github("/pulls?state=open&per_page=100")).map((p) => ({ number: p.number, head: p.head.ref, base: p.base.ref, title: p.title }));
  await loadPrFiles(prs, github);
  const queued = (await github("/actions/runs?status=queued&per_page=100")).workflow_runs ?? [];
  const seen = new Set();
  let superseded = 0;
  for (const r of queued) { const k = r.head_branch; if (seen.has(k)) superseded++; seen.add(k); }
  const log = existsSync(join(DIR, "dispatch.log")) ? readFileSync(join(DIR, "dispatch.log"), "utf8").trim().split("\n").slice(-12) : [];
  const report = buildReport({ usage, prs, ciQueued: queued.length, ciSuperseded: superseded, dispatchLines: log, exhausted: read("limits.json", {}).exhausted ?? {} });
  const state = read("optimizer.json", {});
  const threads = JSON.parse(sh("t3", ["thread", "list", "--project", PROJECT, "--json"]));
  const mine = pickThread(threads, state.threadId);
  const alive = Boolean(mine);
  console.log(JSON.stringify({ at: new Date().toISOString(), thread: alive ? mine.threadId : null, actionable: report.actionable, exceeded: report.exceeded }));
  if (dryRun) { console.log(report.text); return; }
  if (!alive) {
    const out = launchThread(report.text, (prefer) => sh("node", ["tools/agents/delegate.mjs", "run", "--tier", "standard", "--kind", "refactor", "--prefer", prefer, "--no-report",
      "--branch", `optimizer-${Date.now().toString(36)}`, "--title", "Оптимизатор", `${BRIEF}\n\nПервый отчёт:\n${report.text}`], { cwd: new URL("../..", import.meta.url).pathname, stdio: ["ignore", "pipe", "ignore"] }));
    const threadId = JSON.parse(/\{[\s\S]*\}/.exec(out)?.[0] ?? "{}").threadId;
    if (threadId) writeFileSync(STATE, JSON.stringify({ threadId, startedAt: Date.now(), lastSentAt: Date.now(), lastRatioPct: report.ratioPct }));
    return;
  }
  if (!shouldSend({ report, lastSentAt: state.lastSentAt, lastRatioPct: state.lastRatioPct })) return;
  sh("t3", ["thread", "send", mine.threadId, `Отчёт оптимизатора ${new Date().toISOString().slice(11, 16)}Z:\n${report.text}`]);
  writeFileSync(STATE, JSON.stringify({ ...state, threadId: mine.threadId, lastSentAt: Date.now(), lastRatioPct: report.ratioPct }));
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) await main(process.argv.includes("--dry-run"));
