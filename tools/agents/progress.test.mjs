import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadTasks, parseTask, publishNow, renderDigest, summarizeModels, summarizeUsage, syncRoadmap } from "./progress.mjs";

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
  assert.match(html, /Nexeloq<\/td><td align="right"[^>]*>1\/3</);
  assert.match(html, /Groshly<\/td><td align="right"[^>]*>0\/1</);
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
