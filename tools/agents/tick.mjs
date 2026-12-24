#!/usr/bin/env node
// Development-only watchdog, no model calls. Wakes the coordinator thread when
// the pipeline is idle although ready work exists. Run by launchd every 20 min.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const PROJECT = "f4c3cccd-2e33-4f32-9d94-b3a3b71bc7d1";
const COORDINATOR = "mcp:92974e38-d445-451f-9378-f69fc84f524f";
const MIN_EXECUTORS = 4;
const STAMP = join(homedir(), ".config", "nexeloq-agents", "tick-last");

export function decide({ threads, queued, now = Date.now(), lastTickAt = 0 }) {
  const coordinator = threads.find((t) => t.id === COORDINATOR);
  const executors = threads.filter((t) => t.id !== COORDINATOR && ["running", "starting"].includes(t.status)).length;
  if (coordinator && ["running", "starting"].includes(coordinator.status)) return { send: false, reason: "coordinator-busy", executors };
  if (now - lastTickAt < 15 * 60_000) return { send: false, reason: "too-soon", executors };
  if (executors >= MIN_EXECUTORS) return { send: false, reason: "enough-executors", executors };
  if (queued < 1) return { send: false, reason: "no-ready-work", executors };
  return { send: true, reason: "idle-pipeline", executors };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const env = { ...process.env, PATH: `${homedir()}/.local/bin:/opt/homebrew/bin:${process.env.PATH}` };
  const threads = JSON.parse(execFileSync("t3", ["thread", "list", "--project", PROJECT, "--json"], { env, encoding: "utf8" }))
    .filter((t) => !t.settledAt || ["running", "starting"].includes(t.status)).map((t) => ({ id: t.threadId, status: t.status }));
  const { loadMainTasks } = await import("./progress.mjs");
  const tasks = loadMainTasks();
  const done = new Set(tasks.filter((t) => t.status === "done").map((t) => t.id));
  const ready = tasks.filter((t) => t.status === "queued" && (t.depends ?? []).every((d) => done.has(d))).length;
  const lastTickAt = existsSync(STAMP) ? Number(readFileSync(STAMP, "utf8")) : 0;
  const verdict = decide({ threads, queued: ready, lastTickAt });
  console.log(JSON.stringify(verdict));
  if (verdict.send) {
    writeFileSync(STAMP, String(Date.now()));
    execFileSync("t3", ["thread", "send", COORDINATOR, `Тик: исполнителей ${verdict.executors}, готовых задач ${ready}. Запусти готовые через delegate.mjs до 8 параллельно, сам мержи, сам проверяй на проде. Не жди владельца.`], { env, stdio: "inherit" });
  }
}
