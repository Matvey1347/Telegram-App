import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { ORIGINS, acquireLock, keepPublishedT3, loadMainTasks, loadTasks, parseTask, publishNow, renderDigest, siteSignature, summarizeModels, summarizeUsage } from "./progress.mjs";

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

test("accepts backlog tasks", () => {
  assert.equal(parseTask(task({ status: "backlog" })).status, "backlog");
});

test("repository tasks load", () => {
  assert.ok(loadTasks().some((t) => t.project === "groshly"));
});

test("the roadmap command never rewrites docs/ROADMAP.md, so status PRs cannot conflict on it", () => {
  const file = new URL("../../docs/ROADMAP.md", import.meta.url);
  const before = readFileSync(file, "utf8");
  for (const flag of [[], ["--check"], ["--print"]])
    execFileSync(process.execPath, [new URL("./progress.mjs", import.meta.url).pathname, "roadmap", ...flag], { stdio: "pipe" });
  assert.equal(readFileSync(file, "utf8"), before);
});

test("digest counts per project and per stage", () => {
  const tasks = [
    parseTask(task({ id: 1, status: "done" })),
    parseTask(task({ id: 2, status: "in_progress" })),
    parseTask(task({ id: 3, project: "groshly", status: "queued" })),
    parseTask(task({ id: 4, stage: 2 })),
  ];
  const { subject, html } = renderDigest({ tasks, usage: [], now: new Date("2026-12-11T18:00:00Z") });
  assert.match(subject, /Прогресс: готово 1\/4, в работе 1/);
  assert.doesNotMatch(html, /Nexeloq · Groshly<\/div>/);
  assert.equal(html.match(/Этап [123]<|Этап [123]( · сейчас)?<\/div>/g).length >= 3, true);
  assert.match(html, /Открытые задачи<\/td><td align="right"[^>]*>3</);
  assert.doesNotMatch(html, /Nexeloq<\/td><td align="right"/);
  assert.match(html, /Задач этапа: 3/);
  assert.doesNotMatch(html, /готово 1 из 3/);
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

test("a missing T3 report keeps the published 30-day reconciliation with its dates", () => {
  const kept = { sinceDay: "2026-11-13", untilDay: "2026-12-12", readAt: "first", timeZone: "Europe/Warsaw", byProvider: { codex: { usd: 5, unpricedRecords: 0 } } };
  const published = () => ({ spend: { t3: kept } });
  assert.equal(keepPublishedT3({ spend: { perTask: {}, t3: null } }, published).spend.t3, kept);
  const fresh = { byProvider: {} };
  assert.equal(keepPublishedT3({ spend: { t3: fresh } }, published).spend.t3, fresh);
  assert.equal(keepPublishedT3({ spend: { t3: null } }, () => null).spend.t3, null);
});

test("the published reconciliation stays until a comparable one replaces it", () => {
  const row = (sinceDay, untilDay, readAt) => ({ sinceDay, untilDay, readAt });
  const kept = row("2026-09-14", "2026-12-12", "2026-12-12T12:00:00Z");
  const published = () => ({ spend: { t3: null, reconciliation: kept } });
  const pick = (reconciliation, at = "2026-12-14T12:00:00Z", source = published) =>
    keepPublishedT3({ at, spend: { t3: { byProvider: {} }, reconciliation, reconciliationError: reconciliation ? null : "Нет сводки T3" } }, source).spend;
  assert.equal(pick(null).reconciliation, kept);
  assert.equal(pick(null).reconciliationError, "Нет сводки T3");
  const week = row("2026-12-08", "2026-12-14", "2026-12-14T11:00:00Z");
  assert.equal(pick(week).reconciliation, kept);
  assert.equal(pick(week, "2026-12-20T12:00:00Z").reconciliation, week);
  const quarter = row("2026-09-16", "2026-12-14", "2026-12-14T11:00:00Z");
  assert.equal(pick(quarter).reconciliation, quarter);
  assert.equal(pick(null, undefined, () => null).reconciliation, null);
});

test("site refresh is throttled and single-flight", () => {
  const dir = mkdtempSync(join(tmpdir(), "nexeloq-site-"));
  process.env.NEXELOQ_AGENT_STATE = dir;
  try {
    writeFileSync(join(dir, "site-last-local-build"), "x");
    assert.equal(publishNow({ tasks: [], deploy: false }), "throttled");
    writeFileSync(join(dir, "site-publish.lock"), "1");
    assert.equal(publishNow({ tasks: [], deploy: false, minGapMs: 0 }), "busy");
  } finally {
    delete process.env.NEXELOQ_AGENT_STATE;
  }
});

test("unchanged publication records a check and throttles the next tick", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "nexeloq-unchanged-"));
  const oldState = process.env.NEXELOQ_AGENT_STATE, oldRoot = process.env.NEXELOQ_PUBLISHER_ROOT;
  process.env.NEXELOQ_AGENT_STATE = dir;
  process.env.NEXELOQ_PUBLISHER_ROOT = fileURLToPath(new URL("../..", import.meta.url));
  t.after(() => { if (oldState === undefined) delete process.env.NEXELOQ_AGENT_STATE; else process.env.NEXELOQ_AGENT_STATE = oldState; if (oldRoot === undefined) delete process.env.NEXELOQ_PUBLISHER_ROOT; else process.env.NEXELOQ_PUBLISHER_ROOT = oldRoot; rmSync(dir, { recursive: true, force: true }); });
  const snap = { at: new Date().toISOString(), tasks: [], spend: { perTask: {} }, accounts: [] };
  writeFileSync(join(dir, "site-last-main-sha"), "fixture");
  writeFileSync(join(dir, "site-last-signature"), siteSignature(snap));
  assert.equal(publishNow({ snapshot: snap, sha: "fixture" }), "unchanged");
  assert.equal(publishNow({ snapshot: snap, sha: "fixture" }), "throttled");
});

test("the published site is refreshed at most once per hour", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "nexeloq-hourly-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const publisher = join(dir, "fake-host.mjs");
  writeFileSync(publisher, "");
  const stamp = join(dir, "site-last-publish");
  writeFileSync(stamp, "x");
  const ago = new Date(Date.now() - 45 * 60_000);
  utimesSync(stamp, ago, ago);
  // A separate process: the snapshot directory is resolved at import, so it must see this HOME.
  const env = { ...process.env, HOME: dir, NEXELOQ_AGENT_STATE: dir, NEXELOQ_PUBLISHER_ROOT: fileURLToPath(new URL("../..", import.meta.url)), NEXELOQ_TASKS_REF: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), PROGRESS_PUBLISH_SCRIPT: publisher, PROGRESS_PUBLISH_SECRET: "fixture" };
  const run = (...flags) => spawnSync(process.execPath, [fileURLToPath(new URL("./progress.mjs", import.meta.url)), "publish", ...flags], { encoding: "utf8", env }).stderr;
  // The stored main SHA is missing, so main counts as moved: that no longer shortens the interval.
  assert.match(run(), /throttled/);
  // --force skips the "unchanged" check only, never the hour or the retry gap.
  assert.match(run("--force"), /throttled/);
  // A failure is retried after 15 minutes, also inside the hour of the last success.
  writeFileSync(join(dir, "site-publication.json"), JSON.stringify({ pending: { reason: "deploy-failed" } }));
  const attempt = join(dir, "site-last-attempt");
  writeFileSync(attempt, "x");
  utimesSync(attempt, new Date(Date.now() - 10 * 60_000), new Date(Date.now() - 10 * 60_000));
  assert.match(run("--force"), /throttled/);
  const earlier = new Date(Date.now() - 20 * 60_000);
  utimesSync(attempt, earlier, earlier);
  assert.match(run(), /site: published/);
});

test("concurrent publications deploy once, also over a stale lock", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "nexeloq-race-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const publisher = join(dir, "slow-host.mjs"), calls = join(dir, "calls");
  writeFileSync(publisher, `import { appendFileSync } from "node:fs";
appendFileSync(${JSON.stringify(calls)}, "1\\n");
await new Promise((r) => setTimeout(r, 1500));
`);
  const lock = join(dir, "site-publish.lock");
  writeFileSync(lock, "dead");
  utimesSync(lock, new Date(0), new Date(0));
  const env = { ...process.env, HOME: dir, NEXELOQ_AGENT_STATE: dir, NEXELOQ_PUBLISHER_ROOT: fileURLToPath(new URL("../..", import.meta.url)), NEXELOQ_TASKS_REF: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), PROGRESS_PUBLISH_SCRIPT: publisher, PROGRESS_PUBLISH_SECRET: "fixture" };
  const run = () => new Promise((done) => execFile(process.execPath, [fileURLToPath(new URL("./progress.mjs", import.meta.url)), "publish"], { env }, (_error, _out, stderr) => done(stderr)));
  const results = await Promise.all([run(), run(), run(), run()]);
  assert.equal(results.filter((r) => /site: published/.test(r)).length, 1, results.join("---"));
  assert.equal(readFileSync(calls, "utf8"), "1\n");
  assert.equal(existsSync(lock), false);
});

test("only the holder of the takeover guard may replace a stale publication lock", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "nexeloq-guard-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const lock = join(dir, "site-publish.lock"), guard = `${lock}.takeover`;
  const stale = (file) => { writeFileSync(file, "dead"); utimesSync(file, new Date(0), new Date(0)); };
  stale(lock);
  writeFileSync(guard, "other"); // another process is replacing the lock right now
  assert.equal(acquireLock(lock), false);
  assert.equal(readFileSync(lock, "utf8"), "dead", "the lock is left to the guard holder");
  stale(guard); // its owner died: the guard must not block publications for ever
  assert.equal(acquireLock(lock), false);
  assert.equal(acquireLock(lock), true);
  assert.equal(existsSync(guard), false);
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

test("a failed host publication keeps the main snapshot pending until a release succeeds", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "nexeloq-release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cli = new URL("./progress.mjs", import.meta.url);
  const publisher = join(dir, "fake-host.mjs");
  writeFileSync(publisher, `if (process.env.TEST_HOST_FAIL === "1") { console.error("host down"); process.exit(1); }
`);
  const repo = join(dir, "repo");
  mkdirSync(repo);
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  mkdirSync(join(repo, "tasks"));
  for (const [i, status] of ["done", "accepting", "in_progress", "queued"].entries()) {
    writeFileSync(join(repo, "tasks", `${i + 1}-task.md`), task({ id: i + 1, status }));
  }
  git("add", "tasks");
  git("commit", "-q", "-m", "fixture");
  const sha = git("rev-parse", "HEAD").trim();
  const env = { ...process.env, GIT_OBJECT_DIRECTORY: join(repo, ".git", "objects"), HOME: dir, NEXELOQ_AGENT_STATE: dir, NEXELOQ_PUBLISHER_ROOT: fileURLToPath(new URL("../..", import.meta.url)), NEXELOQ_TASKS_REF: sha, PATH: `${dir}:${process.env.PATH}`, PROGRESS_PUBLISH_SCRIPT: publisher, PROGRESS_PUBLISH_SECRET: "fixture" };
  const run = (args, limit = "0") => {
    const result = spawnSync(process.execPath, [fileURLToPath(cli), ...args], { encoding: "utf8", env: { ...env, TEST_HOST_FAIL: limit } });
    assert.equal(result.status, 0, result.stderr);
    return result;
  };
  const file = (name) => join(dir, name);
  const read = (name) => readFileSync(file(name), "utf8");
  const release = () => JSON.parse(read("site-publication.json"));
  const previous = "2026-01-01T00:00:00.000Z";
  const oldMain = "previous-main";
  const statuses = ["done", "accepting", "in_progress", "queued"];
  const expected = loadMainTasks(sha, repo);
  writeFileSync(file("site-publication.json"), JSON.stringify({ publishedAt: previous }));
  writeFileSync(file("site-last-main-sha"), oldMain);
  mkdirSync(file("snapshots"));
  writeFileSync(file(`snapshots/${previous.replaceAll(":", "-")}.json`), JSON.stringify({ at: previous, tasks: [], accounts: [], spend: {} }));

  const history = () => readdirSync(file("snapshots")).map((name) => JSON.parse(read(`snapshots/${name}`)));
  assert.match(run(["publish"], "1").stderr, /deploy-failed/);
  const failed = release();
  assert.equal(failed.publishedAt, previous);
  assert.equal(failed.pending.reason, "deploy-failed");
  assert.ok(history().some((snapshot) => snapshot.at === failed.pending.at));
  assert.equal(read("site-last-main-sha"), oldMain);
  assert.equal(existsSync(file("site-last-publish")), false);
  assert.match(run(["digest", "--no-collect", "--no-snapshot"]).stdout, /Ошибка публикации на progress\.nexeloq\.com/);

  utimesSync(file("site-last-attempt"), new Date(0), new Date(0));
  assert.match(run(["publish"], "1").stderr, /deploy-failed/);
  assert.equal(release().pending.at, failed.pending.at);
  assert.equal(history().length, 2); // the published one and the pending one
  assert.match(run(["publish"], "1").stderr, /throttled/);
  utimesSync(file("site-last-attempt"), new Date(0), new Date(0));
  assert.match(run(["publish"]).stderr, /site: published/);
  assert.equal(read("site-last-main-sha"), sha);
  const index = JSON.parse(read("site/data/index.json"));
  const latest = index.at(-1);
  assert.deepEqual(release(), { publishedAt: latest.at, publishedMainCommit: sha });
  assert.equal(latest.total, expected.length);
  for (const status of statuses) assert.equal(latest[status], expected.filter((task) => task.status === status).length);
  assert.equal(JSON.parse(read(`site/data/${latest.file}`)).mainCommit, sha);
  // Owner decision: one stored snapshot, not a growing history.
  assert.equal(index.length, 1);
  assert.deepEqual(readdirSync(file("site/data")).sort(), [latest.file, "index.json"]);
  assert.equal(history().length, 1);
  const productionIndex = read("site/data/index.json");
  utimesSync(file("site-last-publish"), new Date(0), new Date(0));
  assert.match(run(["publish", "--no-deploy"]).stderr, /site: built/);
  assert.equal(read("site/data/index.json"), productionIndex);
  assert.ok(existsSync(file("site-local/data/index.json")));
  assert.match(run(["site", "--no-deploy"]).stderr, /site-local/);
  assert.equal(read("site/data/index.json"), productionIndex);
  assert.match(run(["publish", "--no-deploy"]).stderr, /throttled/);
  // Local --no-deploy builds keep their snapshots apart: the published history is not written over.
  assert.equal(history().length, 1);
  assert.equal(release().publishedAt, latest.at);
});

test("digest with issue queue never falls back to task files when no queue exists", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "nexeloq-queue-digest-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "config.json"), JSON.stringify({ issueQueue: true }));
  const run = spawnSync(process.execPath, [fileURLToPath(new URL("./progress.mjs", import.meta.url)), "digest", "--no-collect"], {
    encoding: "utf8", env: { ...process.env, NEXELOQ_AGENT_STATE: dir },
  });
  assert.equal(run.status, 0, run.stderr);
  const files = readdirSync(join(dir, "snapshots-local")).filter((name) => name.endsWith(".json"));
  assert.equal(files.length, 1);
  const saved = JSON.parse(readFileSync(join(dir, "snapshots-local", files[0]), "utf8"));
  assert.equal(saved.queue.available, false);
  assert.deepEqual(saved.tasks, []);
  assert.match(run.stdout, /готово 0 из 0/);
  assert.match(run.stdout, /Нет данных очереди/);
});

test("digest shows the published snapshot, also after a failed publication, and local changes do not leak", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "nexeloq-digest-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const publisher = join(dir, "fake-host.mjs");
  writeFileSync(publisher, `if (process.env.TEST_HOST_FAIL === "1") { console.error("host down"); process.exit(1); }
`);
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const env = { ...process.env, HOME: dir, NEXELOQ_AGENT_STATE: dir, NEXELOQ_PUBLISHER_ROOT: fileURLToPath(new URL("../..", import.meta.url)), NEXELOQ_TASKS_REF: sha, PATH: `${dir}:${process.env.PATH}`, PROGRESS_PUBLISH_SCRIPT: publisher, PROGRESS_PUBLISH_SECRET: "fixture" };
  const run = (args, limit = "0") => {
    const r = spawnSync(process.execPath, [fileURLToPath(new URL("./progress.mjs", import.meta.url)), ...args], { encoding: "utf8", env: { ...env, TEST_HOST_FAIL: limit } });
    assert.equal(r.status, 0, r.stderr);
    return r;
  };
  const counts = (html) => Object.fromEntries([
    ["done", "Проверено на проде"],
    ["accepting", "На проде, идёт проверка агентом"],
    ["in_progress", "В работе"],
    ["queued", "Ожидают реализации"],
  ].map(([status, label]) => [status, Number(new RegExp(`${label}</td><td[^>]*>(\\d+)</td>`).exec(html)?.[1])]));
  const shown = (html) => ({
    ready: /готово (\d+) из (\d+)/.exec(html).slice(1).map(Number),
    total: Number(/Всего задач двух проектов: (\d+)/.exec(html)[1]),
    stages: [...html.matchAll(/Задач этапа: (\d+)/g)].map((m) => Number(m[1])),
  });
  // Previously published snapshot: mixed projects, stages and statuses, unlike the files of main.
  const published = "2026-01-01T00:00:00.000Z";
  const mk = (id, project, stage, status) => ({ id, title: `T${id}`, project, stage, status, origin: "owner", links: "", estimate: 0, depends: [], body: "" });
  const tasks = [mk(1, "nexeloq", 1, "done"), mk(2, "groshly", 2, "accepting"), mk(3, "nexeloq", 3, "in_progress"), mk(4, "groshly", 1, "queued"), mk(5, "groshly", 3, "done")];
  mkdirSync(join(dir, "snapshots"));
  const accounts = [{ provider: "codex", label: "Опубликованное окно Codex", weeklyPct: 0, fiveHourPct: 0 }];
  writeFileSync(join(dir, "snapshots", `${published.replaceAll(":", "-")}.json`), JSON.stringify({ at: published, mainCommit: "old", tasks, accounts, spend: { perTask: {}, coordination: null }, merges: [], plan: [] }));
  writeFileSync(join(dir, "site-publication.json"), JSON.stringify({ publishedAt: published }));
  const digest = () => run(["digest", "--no-collect", "--no-snapshot"]).stdout;
  const first = digest();
  assert.deepEqual(shown(first), { ready: [2, 5], total: 5, stages: [2, 1, 2] });
  assert.deepEqual(counts(first), { done: 2, accepting: 1, in_progress: 1, queued: 1 });
  const stamp = new Date(published).toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  assert.ok(first.includes(`Снимок от ${stamp}`));
  assert.match(first, /Опубликованное окно Codex[^]*Неделя 0%/);

  // A failed publication of a newer local snapshot keeps the digest on the published one.
  const failed = run(["digest", "--no-collect", "--publish"], "1");
  assert.match(failed.stderr, /deploy-failed/);
  assert.deepEqual(shown(failed.stdout), { ready: [2, 5], total: 5, stages: [2, 1, 2] });
  assert.deepEqual(counts(failed.stdout), counts(first));
  assert.match(failed.stdout, /Локальный снимок от/);
  assert.match(run(["site"]).stderr, /throttled/);
  assert.match(run(["digest", "--no-collect", "--publish"]).stderr, /throttled/);
  utimesSync(join(dir, "site-last-attempt"), new Date(0), new Date(0));
  // After success the email equals the site index; local files of the worktree are not read.
  writeFileSync(new URL("../../tasks/zz-local-only.md", import.meta.url), task({ id: 9999 }));
  t.after(() => rmSync(new URL("../../tasks/zz-local-only.md", import.meta.url), { force: true }));
  const ok = run(["digest", "--no-collect", "--publish"]);
  const latest = JSON.parse(readFileSync(join(dir, "site", "data", "index.json"), "utf8")).at(-1);
  const after = shown(ok.stdout);
  assert.deepEqual(after.ready, [latest.done, latest.total]);
  assert.deepEqual(counts(ok.stdout), { done: latest.done, accepting: latest.accepting, in_progress: latest.in_progress, queued: latest.queued });
  assert.equal(after.total, latest.total);
  assert.equal(after.stages.reduce((a, b) => a + b, 0), latest.total);
  assert.match(ok.stdout, new RegExp(`Прогресс|Снимок от`));
  // No publication at all is stated explicitly and falls back to local data.
  rmSync(join(dir, "site-publication.json"));
  assert.match(digest(), /Публикации сайта нет/);
});

test("the generated table is not committed to docs/ROADMAP.md", () => {
  const roadmap = readFileSync(new URL("../../docs/ROADMAP.md", import.meta.url), "utf8");
  assert.ok(!roadmap.includes("tasks:table:start"), "status PRs would conflict on a committed table");
});
