#!/usr/bin/env node
// Development-only: task queue, owner digest and subscription-limit ledger.
// Reads tasks/*.md and tasks/usage/*.json; never runs in production.
// Rules: docs/agents/PROGRESS_AND_USAGE.md.
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const STATUSES = {
  done: { label: "готово", color: "#3fa34d" },
  accepting: { label: "на проде, ждёт приёмки", color: "#4a90d9" },
  in_progress: { label: "в работе", color: "#e0a526" },
  queued: { label: "в очереди", color: "#c9ced6" },
};
export const PROJECTS = { nexeloq: "Nexeloq", groshly: "Groshly" };
export const STAGES = { 1: "Этап 1 · базовый функционал", 2: "Этап 2 · AI-автоматизация" };
export const PROVIDERS = ["claude", "codex"];
export const RESERVE_PCT = 10; // weekly limit kept for the owner's own work

export function parseTask(text, file = "?") {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!m) throw new Error(`${file}: no front matter`);
  const t = {};
  for (const line of m[1].split("\n")) {
    const i = line.indexOf(":");
    if (i < 0) continue;
    const key = line.slice(0, i).trim();
    const raw = line.slice(i + 1).trim();
    t[key] = raw.startsWith("[")
      ? raw.slice(1, -1).split(",").map((s) => s.trim()).filter(Boolean).map(Number)
      : /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw;
  }
  for (const k of ["id", "title", "project", "stage", "status", "order"])
    if (t[k] === undefined || t[k] === "") throw new Error(`${file}: missing ${k}`);
  if (!STATUSES[t.status]) throw new Error(`${file}: unknown status ${t.status}`);
  if (!PROJECTS[t.project]) throw new Error(`${file}: unknown project ${t.project}`);
  if (!STAGES[t.stage]) throw new Error(`${file}: unknown stage ${t.stage}`);
  return { depends: [], links: "", estimate: 0, ...t, body: m[2].trim() };
}

export function loadTasks(dir = join(ROOT, "tasks")) {
  const tasks = readdirSync(dir)
    .filter((f) => f.endsWith(".md") && f !== "README.md")
    .map((f) => parseTask(readFileSync(join(dir, f), "utf8"), f));
  const ids = new Set();
  for (const t of tasks) {
    if (ids.has(t.id)) throw new Error(`duplicate task id ${t.id}`);
    ids.add(t.id);
  }
  return tasks.sort((a, b) => a.stage - b.stage || a.order - b.order);
}

export function loadUsage(dir = join(ROOT, "tasks", "usage")) {
  let files = [];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  return files.map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")));
}

const count = (list, status) => list.filter((t) => t.status === status).length;

// Spend is in percentage points of each provider's weekly limit.
export function summarizeUsage(tasks, usage) {
  const spend = usage.filter((u) => u.kind === "spend");
  const latest = {};
  for (const s of usage.filter((u) => u.kind === "snapshot"))
    if (!latest[s.provider] || s.at > latest[s.provider].at) latest[s.provider] = s;
  const perTask = new Map();
  for (const u of spend) {
    const row = perTask.get(u.task) ?? { claude: 0, codex: 0, rework: 0, plan: {} };
    row[u.provider] += u.weeklyPct ?? 0;
    if (u.role === "review" || u.role === "fix") row.rework += u.weeklyPct ?? 0;
    if (u.role === "plan") row.plan[u.provider] = (row.plan[u.provider] ?? 0) + (u.weeklyPct ?? 0);
    perTask.set(u.task, row);
  }
  const flags = [];
  for (const p of PROVIDERS) {
    const used = latest[p]?.weeklyUsedPct;
    if (used === undefined) flags.push(`${p}: нет свежего снимка лимитов, ввести вручную (progress.mjs snapshot).`);
    else if (used >= 100 - RESERVE_PCT) flags.push(`${p}: использовано ${used}% недели, это резерв владельца. Новые задачи на ${p} не запускать.`);
    else if (used >= 100 - RESERVE_PCT - 15) flags.push(`${p}: использовано ${used}%, до резерва ${100 - RESERVE_PCT - used} п.п.`);
  }
  for (const t of tasks) {
    const r = perTask.get(t.id);
    if (!r) continue;
    const total = r.claude + r.codex;
    if (t.estimate && total > t.estimate * 1.5)
      flags.push(`#${t.id} ${t.title}: потрачено ${round(total)} п.п. при оценке ${t.estimate}.`);
    if (total > 0 && r.rework / total > 0.4)
      flags.push(`#${t.id}: ${Math.round((r.rework / total) * 100)}% ушло на ревью и переделки, ТЗ слабое.`);
    if ((r.plan.codex ?? 0) > 2)
      flags.push(`#${t.id}: Codex потратил ${round(r.plan.codex)} п.п. на план. План дешевле делать Claude, реализацию отдавать Codex.`);
  }
  return { latest, perTask, flags };
}

const round = (n) => Math.round(n * 10) / 10;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// One table row of coloured segments, one segment per task (email safe).
function bar(list, height = 10) {
  if (!list.length) return "";
  const w = (100 / list.length).toFixed(2);
  const cells = list
    .map((t) => `<td width="${w}%" style="background:${STATUSES[t.status].color};height:${height}px;font-size:0;line-height:0;border-right:2px solid #fff" title="${esc(`#${t.id} ${t.title}`)}">&nbsp;</td>`)
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border-radius:4px"><tr>${cells}</tr></table>`;
}

function stageLine(tasks) {
  const cells = Object.keys(STAGES).map((s) => {
    const list = tasks.filter((t) => String(t.stage) === s);
    const done = count(list, "done");
    const pct = list.length ? Math.round((done / list.length) * 100) : 0;
    const active = list.some((t) => t.status !== "done" && t.status !== "queued");
    return `<td width="50%" style="padding:0 6px 0 0;vertical-align:top">
<div style="font:600 13px Arial,sans-serif;color:${active ? "#1f2328" : "#8a929b"}">${STAGES[s]}${active ? " · идём здесь" : ""}</div>
<div style="font:12px Arial,sans-serif;color:#57606a;margin:2px 0 4px">${done}/${list.length} готово · ${pct}%</div>
${bar(list, 12)}</td>`;
  });
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${cells.join("")}</tr></table>`;
}

function projectBlock(project, tasks) {
  const list = tasks.filter((t) => t.project === project);
  if (!list.length) return "";
  const rows = list
    .map((t) => `<tr><td style="padding:4px 0;font:13px Arial,sans-serif;color:#1f2328"><span style="display:inline-block;width:8px;height:8px;background:${STATUSES[t.status].color};border-radius:2px"></span>&nbsp; #${t.id} · ${esc(t.title)}${t.links ? ` <span style="color:#8a929b">(${esc(t.links)})</span>` : ""}</td><td align="right" style="font:12px Arial,sans-serif;color:${STATUSES[t.status].color === "#c9ced6" ? "#8a929b" : STATUSES[t.status].color};white-space:nowrap">${STATUSES[t.status].label}</td></tr>`)
    .join("");
  return `<h3 style="font:600 15px Arial,sans-serif;margin:20px 0 6px">${PROJECTS[project]} <span style="color:#3fa34d">${count(list, "done")}/${list.length}</span> <span style="font-weight:400;font-size:12px;color:#57606a">· в работе ${count(list, "in_progress")} · ждёт приёмки ${count(list, "accepting")} · в очереди ${count(list, "queued")}</span></h3>
${bar(list)}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px">${rows}</table>`;
}

function usageBlock(tasks, summary, optimizerNotes) {
  const limits = PROVIDERS.map((p) => {
    const s = summary.latest[p];
    const used = s?.weeklyUsedPct;
    const fill = used === undefined ? 0 : Math.min(used, 100);
    const color = used === undefined ? "#c9ced6" : used >= 100 - RESERVE_PCT ? "#d64545" : used >= 75 ? "#e0a526" : "#3fa34d";
    return `<tr><td style="font:13px Arial,sans-serif;padding:3px 8px 3px 0;white-space:nowrap">${p === "claude" ? "Claude Max" : "Codex"}</td>
<td width="100%"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${fill ? `<td width="${fill}%" style="background:${color};height:10px;font-size:0">&nbsp;</td>` : ""}<td style="background:#eef0f3;height:10px;font-size:0">&nbsp;</td><td width="${RESERVE_PCT}%" style="background:#f6d5d5;height:10px;font-size:0">&nbsp;</td></tr></table></td>
<td style="font:12px Arial,sans-serif;color:#57606a;padding-left:8px;white-space:nowrap">${used === undefined ? "нет данных" : `неделя ${used}%${s.fiveHourUsedPct !== undefined ? ` · 5 ч ${s.fiveHourUsedPct}%` : ""}`}</td></tr>`;
  }).join("");
  const top = [...summary.perTask.entries()]
    .map(([id, r]) => ({ id, r, t: tasks.find((x) => x.id === id) }))
    .sort((a, b) => b.r.claude + b.r.codex - (a.r.claude + a.r.codex))
    .slice(0, 6)
    .map(({ id, r, t }) => `<tr><td style="font:13px Arial,sans-serif;padding:2px 0">#${id} ${esc(t?.title ?? "")}</td><td align="right" style="font:12px Arial,sans-serif;color:#57606a;white-space:nowrap">Claude ${round(r.claude)} · Codex ${round(r.codex)} п.п.${t?.estimate ? ` / оценка ${t.estimate}` : ""}</td></tr>`)
    .join("");
  const flags = summary.flags.map((f) => `<li>${esc(f)}</li>`).join("");
  return `<h3 style="font:600 15px Arial,sans-serif;margin:24px 0 6px">Расходы лимитов</h3>
<div style="font:12px Arial,sans-serif;color:#57606a;margin-bottom:6px">Розовый хвост — ${RESERVE_PCT}% недели, резерв владельца. Агенты туда не заходят.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${limits}</table>
${top ? `<div style="font:600 13px Arial,sans-serif;margin:12px 0 4px">Больше всего ушло на</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${top}</table>` : `<div style="font:13px Arial,sans-serif;color:#8a929b;margin-top:8px">Записей расходов по задачам пока нет.</div>`}
${flags ? `<div style="font:600 13px Arial,sans-serif;margin:12px 0 4px">Проблемы</div><ul style="font:13px Arial,sans-serif;margin:0;padding-left:18px">${flags}</ul>` : ""}
${optimizerNotes ? `<div style="font:600 13px Arial,sans-serif;margin:12px 0 4px">План оптимизации</div><div style="font:13px Arial,sans-serif;white-space:pre-line">${esc(optimizerNotes)}</div>` : ""}`;
}

export function renderDigest({ tasks, usage, now = new Date(), optimizerNotes = "" }) {
  const summary = summarizeUsage(tasks, usage);
  const legend = Object.values(STATUSES)
    .map((s) => `<span style="display:inline-block;width:9px;height:9px;background:${s.color};border-radius:2px"></span> ${s.label}`)
    .join(" &nbsp; ");
  const stamp = now.toISOString().slice(0, 16).replace("T", ", ");
  const done = count(tasks, "done");
  const subject = `Nexeloq · Groshly — дайджест ${stamp} UTC: готово ${done} из ${tasks.length}`;
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#f4f5f7">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:16px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#fff;border-radius:8px"><tr><td style="padding:20px">
<h2 style="font:700 18px Arial,sans-serif;margin:0 0 4px">Nexeloq · Groshly</h2>
<div style="font:12px Arial,sans-serif;color:#57606a;margin-bottom:14px">${stamp} UTC · задач ${tasks.length}</div>
${stageLine(tasks)}
<div style="font:12px Arial,sans-serif;color:#57606a;margin:12px 0 0">${legend}</div>
${Object.keys(PROJECTS).map((p) => projectBlock(p, tasks)).join("")}
${usageBlock(tasks, summary, optimizerNotes)}
</td></tr></table></td></tr></table></body></html>`;
  return { subject, html, summary };
}

const MARK_START = "<!-- tasks:table:start -->";
const MARK_END = "<!-- tasks:table:end -->";
export function roadmapTable(tasks) {
  const rows = tasks.map((t) => `| ${t.id} | ${PROJECTS[t.project]} | ${t.stage} | ${t.title} | ${STATUSES[t.status].label} | ${t.links || "—"} | ${t.depends.length ? t.depends.join(", ") : "—"} |`);
  return [MARK_START, "| # | Проект | Этап | Задача | Статус | Issue / PR | Зависит от |", "|---|---|---|---|---|---|---|", ...rows, MARK_END].join("\n");
}
export function syncRoadmap(text, tasks) {
  const a = text.indexOf(MARK_START);
  const b = text.indexOf(MARK_END);
  if (a < 0 || b < 0) throw new Error("docs/ROADMAP.md: table markers not found");
  return text.slice(0, a) + roadmapTable(tasks) + text.slice(b + MARK_END.length);
}

function args(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++)
    if (argv[i].startsWith("--")) o[argv[i].slice(2)] = argv[i + 1]?.startsWith("--") || argv[i + 1] === undefined ? true : argv[++i];
  return o;
}
const num = (v) => (v === undefined || v === true ? undefined : Number(v));

function writeRecord(rec) {
  const dir = join(ROOT, "tasks", "usage");
  mkdirSync(dir, { recursive: true });
  const name = `${rec.at.slice(0, 10)}-${rec.kind}-${rec.task ?? rec.provider}-${randomBytes(3).toString("hex")}.json`;
  writeFileSync(join(dir, name), JSON.stringify(rec, null, 2) + "\n");
  console.log(`tasks/usage/${name}`);
}

function main([cmd, ...rest]) {
  const o = args(rest);
  const at = new Date().toISOString();
  if (cmd === "digest") {
    let notes = "";
    try { notes = readFileSync(join(ROOT, "tasks", "optimizer.md"), "utf8").replace(/^#.*\n/, "").trim(); } catch {}
    const { subject, html } = renderDigest({ tasks: loadTasks(), usage: loadUsage(), optimizerNotes: notes });
    if (o.out) writeFileSync(o.out, html);
    console.log(o.out ? subject : html);
  } else if (cmd === "roadmap") {
    const file = join(ROOT, "docs", "ROADMAP.md");
    const text = readFileSync(file, "utf8");
    const next = syncRoadmap(text, loadTasks());
    if (o.check && next !== text) {
      console.error("docs/ROADMAP.md is out of date: node tools/agents/progress.mjs roadmap");
      process.exit(1);
    }
    if (!o.check) writeFileSync(file, next);
  } else if (cmd === "log") {
    if (!PROVIDERS.includes(o.provider) || o.task === undefined) throw new Error("log needs --task and --provider claude|codex");
    writeRecord({ kind: "spend", at, task: Number(o.task), provider: o.provider, role: o.role ?? "impl", model: o.model, weeklyPct: num(o.weekly), fiveHourPct: num(o["five-hour"]), minutes: num(o.minutes), source: o.source ?? "manual", note: o.note });
  } else if (cmd === "snapshot") {
    if (!PROVIDERS.includes(o.provider)) throw new Error("snapshot needs --provider claude|codex");
    writeRecord({ kind: "snapshot", at, provider: o.provider, weeklyUsedPct: num(o["weekly-used"]), fiveHourUsedPct: num(o["five-hour-used"]), resetsAt: o.resets, source: o.source ?? "manual" });
  } else if (cmd === "usage") {
    const s = summarizeUsage(loadTasks(), loadUsage());
    console.log(JSON.stringify({ latest: s.latest, perTask: Object.fromEntries(s.perTask), flags: s.flags }, null, 2));
  } else {
    console.log("usage: progress.mjs digest [--out f.html] | roadmap [--check] | log --task N --provider claude|codex --weekly P [--role plan|impl|review|fix] | snapshot --provider P --weekly-used P | usage");
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main(process.argv.slice(2));
