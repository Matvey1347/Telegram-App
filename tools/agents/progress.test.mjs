import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ORIGINS, loadMainTasks, loadTasks, parseTask, publishNow, renderDigest, siteSignature, summarizeModels, summarizeUsage, syncRoadmap } from "./progress.mjs";

const task = (fields) =>
  `---\n${Object.entries({ id: 1, title: "T", project: "nexeloq", stage: 1, status: "queued", order: 1, ...fields })
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? `[${v.join(", ")}]` : v}`)
    .join("\n")}\n---\nbody`;

test("parses front matter with lists and numbers", () => {
  const t = parseTask(task({ depends: [0, 2], estimate: 3 }));
  assert.deepEqual(t.depends, [0, 2]);
  assert.equal(t.estimate, 3);
  assert.equal(t.body, "body");
});

test("rejects unknown status, project and missing fields", () => {
  assert.throws(() => parseTask(task({ status: "todo" })), /unknown status/);
  assert.throws(() => parseTask(task({ project: "other" })), /unknown project/);
  assert.throws(() => parseTask("---\nid: 1\n---\n"), /missing title/);
});

test("repository tasks load and the roadmap table is in sync", () => {
  const tasks = loadTasks();
  assert.ok(tasks.some((t) => t.project === "groshly"));
  const roadmap = readFileSync(new URL("../../docs/ROADMAP.md", import.meta.url), "utf8");
  assert.equal(syncRoadmap(roadmap, tasks), roadmap);
});

test("digest counts per project and per stage", () => {
  const tasks = [
    parseTask(task({ id: 1, status: "done" })),
    parseTask(task({ id: 2, status: "in_progress" })),
    parseTask(task({ id: 3, project: "groshly", status: "queued" })),
    parseTask(task({ id: 4, stage: 2 })),
  ];
  const { subject, html } = renderDigest({ tasks, usage: [], now: new Date("2026-12-11T18:00:00Z") });
  assert.match(subject, /Этап 1: готово 1\/3, в работе 1/);
  assert.match(html, /Все задачи<\/td><td align="right"[^>]*>1\/4</);
  assert.doesNotMatch(html, /Nexeloq<\/td><td align="right"/);
  assert.match(html, /готово 1 из 3/);
  assert.match(html, /Данных о лимитах нет/);
});

test("usage flags reserve, overruns, rework and Codex planning", () => {
  const tasks = [parseTask(task({ id: 1, estimate: 2 }))];
  const usage = [
    { kind: "snapshot", at: "2026-12-10", provider: "codex", weeklyUsedPct: 50 },
    { kind: "snapshot", at: "2026-12-11", provider: "codex", weeklyUsedPct: 91 },
    { kind: "snapshot", at: "2026-12-11", provider: "claude", weeklyUsedPct: 40 },
    { kind: "spend", task: 1, provider: "codex", role: "plan", weeklyPct: 3 },
    { kind: "spend", task: 1, provider: "claude", role: "fix", weeklyPct: 3 },
  ];
  const { flags, perTask } = summarizeUsage(tasks, usage);
  assert.equal(perTask.get(1).codex, 3);
  assert.ok(flags.some((f) => f.startsWith("codex: использовано 91%")));
  assert.ok(!flags.some((f) => f.startsWith("claude:")));
  assert.ok(flags.some((f) => /оценке 2/.test(f)));
  assert.ok(flags.some((f) => /переделки/.test(f)));
  assert.ok(flags.some((f) => /на план/.test(f)));
});

test("summarizeModels totals spend per model and per closed task", () => {
  const tasks = [{ id: 1, status: "done" }, { id: 2, status: "in_progress" }, { id: 3, status: "queued" }];
  const perTask = { 1: { models: { opus: 6, sonnet: 4 } }, 2: { models: { sonnet: 5 } } };
  const m = summarizeModels(tasks, perTask);
  assert.deepEqual(Object.keys(m), ["sonnet", "opus"]);
  assert.equal(m.sonnet.usd, 9);
  assert.equal(m.sonnet.tasks, 2);
  assert.equal(m.sonnet.usdPerClosedTask, 9);
  assert.equal(m.opus.usdPerClosedTask, 6);
  assert.equal(m.opus.byStatus.done, 6);
});

test("site signature changes with displayed model spend rather than log metadata", () => {
  const coordination = { usd: 20, models: { "gpt-6.2-sol": 20 }, tokens: 100, lastAt: "first" };
  const t3 = { sinceDay: "2026-11-13", untilDay: "2026-12-12", readAt: "first", byProvider: {} };
  const snap = { tasks: [], spend: { perTask: {}, coordination, t3 } };
  const original = siteSignature(snap);
  coordination.tokens++;
  coordination.lastAt = t3.readAt = "second";
  assert.equal(siteSignature(snap), original);
  coordination.models["gpt-6.2-sol"] += 0.01;
  assert.notEqual(siteSignature(snap), original);
});

test("site refresh is throttled and single-flight", () => {
  const dir = mkdtempSync(join(tmpdir(), "nexeloq-site-"));
  process.env.NEXELOQ_AGENT_STATE = dir;
  try {
    writeFileSync(join(dir, "site-last-publish"), "x");
    assert.equal(publishNow({ tasks: [], deploy: false }), "throttled");
    writeFileSync(join(dir, "site-publish.lock"), "1");
    assert.equal(publishNow({ tasks: [], deploy: false, minGapMs: 0 }), "busy");
  } finally {
    delete process.env.NEXELOQ_AGENT_STATE;
  }
});

test("origin defaults to owner and rejects unknown values", () => {
  assert.equal(parseTask(task({ id: 1 })).origin, "owner");
  assert.equal(parseTask(task({ id: 2, origin: "coordinator" })).origin, "coordinator");
  assert.throws(() => parseTask(task({ id: 3, origin: "robot" })), /unknown origin/);
  assert.equal(ORIGINS.agent, "найдено исполнителем");
});

test("site, digest and spend read tasks from the main ref, not the current worktree", () => {
  const dir = mkdtempSync(join(tmpdir(), "nexeloq-main-"));
  const git = (...a) => execFileSync("git", ["-C", dir, ...a], { stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  mkdirSync(join(dir, "tasks"));
  writeFileSync(join(dir, "tasks", "1-a.md"), task({ id: 1 }));
  git("add", ".");
  git("commit", "-q", "-m", "main");
  // An executor worktree has an extra, unmerged task: it must not reach the site or the email.
  writeFileSync(join(dir, "tasks", "2-b.md"), task({ id: 2 }));
  assert.deepEqual(loadMainTasks("main", dir).map((t) => t.id), [1]);
  assert.equal(loadTasks(join(dir, "tasks")).length, 2);
});

test("main tasks: missing ref falls back to local main and a bad task file is skipped", () => {
  const dir = mkdtempSync(join(tmpdir(), "nexeloq-fb-"));
  const git = (...a) => execFileSync("git", ["-C", dir, ...a], { stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  mkdirSync(join(dir, "tasks"));
  writeFileSync(join(dir, "tasks", "1-a.md"), task({ id: 1 }));
  writeFileSync(join(dir, "tasks", "2-bad.md"), task({ id: 2, origin: "robot" }));
  git("add", ".");
  git("commit", "-q", "-m", "main");
  assert.deepEqual(loadMainTasks("origin/main", dir).map((t) => t.id), [1]);
  assert.throws(() => loadMainTasks("origin/none", mkdtempSync(join(tmpdir(), "nexeloq-empty-"))), /no tasks/);
});
