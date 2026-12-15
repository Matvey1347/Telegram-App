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

// Compact, model-free report: only numbers and short lines.
export function buildReport({ usage = {}, prs = [], ciQueued = 0, ciSuperseded = 0, dispatchLines = [], exhausted = {}, now = Date.now() }) {
  const ratio = costRatio(usage);
  const groups = {};
  for (const p of prs) { const id = prTaskId(p); if (id) (groups[id] ??= []).push(p.number); }
  const dupes = Object.entries(groups).filter(([, n]) => n.length > 1).map(([id, n]) => `#${id}: ${n.map((x) => `PR ${x}`).join(", ")}`);
  const ticks = dispatchLines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const stopped = ticks.flatMap((t) => t.stopped ?? []);
  const limitTicks = ticks.filter((t) => t.reason === "limits").length;
  const out = Object.entries(exhausted).filter(([, until]) => until > now).map(([id, until]) => `${id} до ${new Date(until).toISOString().slice(5, 16)}Z`);
  const lowWeekly = (usage.accounts ?? []).filter((a) => a.weeklyPct >= 90).map((a) => `${a.label} ${a.weeklyPct}%`);
  const lines = [ratio.line];
  if (usage.optimizer?.usd) lines.push(`Сам оптимизатор: $${Math.round(usage.optimizer.usd)}.`);
  if (dupes.length) lines.push(`Несколько открытых PR на задачу (дубль или срезы): ${dupes.join("; ")}.`);
  if (stopped.length) lines.push(`Диспетчер остановил треды без прогресса: ${stopped.join(", ")}.`);
  if (ciQueued > 10 || ciSuperseded) lines.push(`CI: в очереди ${ciQueued}, устаревших прогонов ${ciSuperseded}.`);
  if (limitTicks) lines.push(`Тиков без запуска из-за лимитов: ${limitTicks}.`);
  if (out.length || lowWeekly.length) lines.push(`Лимиты: ${[...out, ...lowWeekly].join(", ")}.`);
  const actionable = ratio.exceeded || dupes.length > 0 || stopped.length > 0 || ciQueued > 10 || ciSuperseded > 0 || limitTicks > 0 || out.length > 0 || lowWeekly.length > 0;
  return { actionable, text: lines.join("\n") };
}

export function shouldSend({ report, lastSentAt = 0, now = Date.now() }) {
  if (now - lastSentAt < 55 * 60_000) return false;
  return report.actionable || now - lastSentAt >= QUIET_MS;
}

export const BRIEF = `Ты «Оптимизатор» проекта Nexeloq, постоянный тред рядом с «Координатором». Если есть инструмент t3_thread_organize, закрепи (pin) этот тред.
Цель: держать расход токенов и флоу разработки оптимальными. Раз в час tools/agents/optimizer.mjs присылает короткий отчёт: доля координации (порог 25%), дубли PR, треды без прогресса, очередь CI, лимиты аккаунтов. Историю не перечитывай, работай только по последнему отчёту и docs/agents/OPTIMIZER.md.
Как действуешь: короткий ход (до 10 вызовов). Рутину и правки отдавай Codex через node tools/agents/delegate.mjs run (порядок аккаунтов Богдан, Дима, Pro уже в config.json), сам код не пиши. Трудный анализ или решение: отдельный тред Claude Opus через delegate.mjs run --tier critical, не в своём контексте. Каждая правка = маленький PR, мерж после зелёного CI и ревью другим провайдером, не в окне ±30 мин от публикаций. Выводы пиши в docs/agents/MODEL_LEARNINGS.md, пожелания владельца в OWNER_WISHES.md.
Нечего делать: ответь одной строкой «ок» и закончи ход. При ~100k токенов контекста: скилл handoff в docs/agents/OPTIMIZER_HANDOFF.md, затем t3_thread_organize settle; новый тред запустится сам. Секреты не печатать.`;

function sh(cmd, args, opts = {}) {
  const env = { ...process.env, PATH: `${homedir()}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH ?? ""}` };
  return execFileSync(cmd === "node" ? process.execPath : cmd, args, { env, encoding: "utf8", ...opts });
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
  const prs = (await github("/pulls?state=open&per_page=100")).map((p) => ({ number: p.number, head: p.head.ref, title: p.title }));
  const queued = (await github("/actions/runs?status=queued&per_page=100")).workflow_runs ?? [];
  const seen = new Set();
  let superseded = 0;
  for (const r of queued) { const k = r.head_branch; if (seen.has(k)) superseded++; seen.add(k); }
  const log = existsSync(join(DIR, "dispatch.log")) ? readFileSync(join(DIR, "dispatch.log"), "utf8").trim().split("\n").slice(-12) : [];
  const report = buildReport({ usage, prs, ciQueued: queued.length, ciSuperseded: superseded, dispatchLines: log, exhausted: read("limits.json", {}).exhausted ?? {} });
  const state = read("optimizer.json", {});
  const threads = JSON.parse(sh("t3", ["thread", "list", "--project", PROJECT, "--json"]));
  const mine = threads.find((t) => t.threadId === state.threadId);
  const alive = mine && !mine.settledAt && !["failed", "interrupted"].includes(mine.status);
  console.log(JSON.stringify({ at: new Date().toISOString(), thread: alive ? state.threadId : null, actionable: report.actionable }));
  if (dryRun) { console.log(report.text); return; }
  if (!alive) {
    const out = sh("node", ["tools/agents/delegate.mjs", "run", "--tier", "standard", "--kind", "refactor", "--prefer", "codex", "--no-report",
      "--branch", `optimizer-${Date.now().toString(36)}`, "--title", "Оптимизатор", `${BRIEF}\n\nПервый отчёт:\n${report.text}`], { cwd: new URL("../..", import.meta.url).pathname, stdio: ["ignore", "pipe", "ignore"] });
    const threadId = JSON.parse(/\{[\s\S]*\}/.exec(out)?.[0] ?? "{}").threadId;
    if (threadId) writeFileSync(STATE, JSON.stringify({ threadId, startedAt: Date.now(), lastSentAt: Date.now() }));
    return;
  }
  if (!shouldSend({ report, lastSentAt: state.lastSentAt })) return;
  sh("t3", ["thread", "send", state.threadId, `Отчёт оптимизатора ${new Date().toISOString().slice(11, 16)}Z:\n${report.text}`]);
  writeFileSync(STATE, JSON.stringify({ ...state, lastSentAt: Date.now() }));
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) await main(process.argv.includes("--dry-run"));
