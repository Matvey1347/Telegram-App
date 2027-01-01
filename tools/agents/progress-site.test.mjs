import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

// Runs the static progress page against a synthetic snapshot in a stubbed DOM.
const html = readFileSync(new URL("./progress-site/index.html", import.meta.url), "utf8");
const script = html.split("<script>")[1].split("</script>")[0];

const task = (id, status, stage, project, extra = {}) => ({ id, title: `Задача ${id}`, project, stage, status, links: "", estimate: 1, depends: [], body: "b", ...extra });
const snapshot = {
  at: "2026-12-12T00:00:00.000Z",
  tasks: [task(1, "done", 1, "nexeloq"), task(2, "in_progress", 1, "nexeloq"), task(3, "queued", 1, "groshly"), task(4, "queued", 2, "nexeloq")],
  accounts: [{ label: "Codex Plus", weeklyPct: null, fiveHourPct: 0, minFreeWeeklyPct: 20 }],
  merges: [
    ...Array.from({ length: 10 }, (_, n) => ({ number: 160 - n, date: "2026-12-12", title: `PR ${160 - n}` })),
    { number: 144, date: "2026-12-12", title: "R2: Исправление редактора" },
  ],
  spend: {
    t3: { sinceDay: "2026-11-13", untilDay: "2026-12-12", readAt: "2026-12-12T00:00:00Z", byProvider: { codex: { usd: 99.57, unpricedRecords: 2 } } },
    perTask: {
      1: { usd: 10, usdClaude: 10, usdCodex: 0, usdReview: 2, claude: 1, codex: 0, models: { "claude-opus-5-5": 6, "claude-sonnet-5-5": 4 }, sessions: 2, firstAt: null, lastAt: null },
      2: { usd: 5, usdClaude: 5, usdCodex: 0, usdReview: 0, claude: 1, codex: 0, models: { "claude-sonnet-5-5": 4, "gpt-6.2-sol": 1 }, sessions: 1, firstAt: null, lastAt: null },
    },
    coordination: { usd: 1, usdClaude: 1, usdCodex: 0, claude: 0, codex: 0, models: { "claude-sonnet-5-5": 1 } },
  },
};

async function render(hash, selector = "#view", property = "innerHTML", data = snapshot) {
  const nodes = {};
  const el = (id) => (nodes[id] ??= { innerHTML: "", textContent: "", value: "" });
  const sandbox = {
    document: { querySelector: (s) => el(s) },
    location: { hash },
    window: { scrollTo() {} },
    fetch: async (u) => ({ json: async () => (u.endsWith("index.json") ? [{ file: "a.json", at: snapshot.at, usd: 15 }] : data) }),
    console,
  };
  sandbox.window.location = sandbox.location;
  vm.createContext(sandbox);
  vm.runInContext(script, sandbox);
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  return el(selector)[property];
}

test("budget and history keep wide tables inside scrollable regions", async () => {
  const data = structuredClone(snapshot);
  data.budget = { trend: [{ week: "2026-W50", tasks: 2, tokensPerTask: 1000, usdPerTask: 1, inputShare: 0.9, outputShare: 0.1 }], overBudget: [{ id: 2, title: "Task", reason: "Over budget", tokens: 2000, budget: 1000 }] };
  data.health = { rows: [{ id: 2, title: "Task", flags: [], spent: 3, estimate: 1 }], stages: [{ stage: 1, spent: 3, estimate: 1, ratio: 3 }] };
  for (const hash of ["#budget", "#history"]) {
    const view = await render(hash, "#view", "innerHTML", data);
    const tables = [...view.matchAll(/<table\b/g)];
    assert.ok(tables.length > 0);
    assert.equal((view.match(/<div class="scroll"><table\b/g) || []).length, tables.length, hash);
  }
});

test("completed tasks are absent from task and expense lists", async () => {
  const data = structuredClone(snapshot);
  data.tasks.forEach((item) => { item.section = "fix"; });
  const tasks = await render("#tasks", "#view", "innerHTML", data);
  const spend = await render("#spend", "#view", "innerHTML", data);
  assert.doesNotMatch(tasks, /#1 Задача 1/);
  assert.doesNotMatch(spend, /#1 Задача 1/);
  assert.match(tasks, /#2 Задача 2/);
});

test("queue digest accepts published tasks and retains the completed count", async () => {
  const { applyQueueSnapshot } = await import("./snapshot.mjs");
  const { renderDigest } = await import("./progress.mjs");
  const queue = { readAt: "2026-12-26T10:00:00Z", tasks: [
    { id: 8, issue: 99, title: "Open task", status: "queued", order: 1, labels: [], blockedBy: [] },
    { id: 9, issue: 100, title: "Completed task", status: "done", order: 1, labels: [], blockedBy: [] },
  ] };
  const published = applyQueueSnapshot(snapshot, queue, { includeIssueTitles: true, publicOutput: true });
  const digest = renderDigest({ tasks: published.tasks, queue: published.queue, state: { accounts: [], perTask: {} } });
  assert.match(digest.subject, /готово 1\/2/);
  assert.match(digest.html, /Open task/);
  assert.doesNotMatch(digest.html, /Completed task/);
});

test("queue digest distinguishes backlog and manual work and omits advice for absent tasks", async () => {
  const { renderDigest } = await import("./progress.mjs");
  const tasks = [{ id: 8, issue: 80, title: "Deferred", status: "backlog" }, { id: 9, issue: 90, title: "Manual", status: "manual" }];
  const state = { accounts: [], perTask: { 999: { usd: 1, claude: 10, codex: 0, review: 9, models: {} } } };
  const { html } = renderDigest({ tasks, queue: { available: true, completedCount: 0 }, state });
  assert.match(html, /в бэклоге/);
  assert.match(html, /выполняется вручную/);
  assert.doesNotMatch(html, /#999/);
});

test("queue refresh signature ignores read time but detects dependency changes", async () => {
  const { siteSignature } = await import("./progress.mjs");
  const a = { ...structuredClone(snapshot), queue: { available: true, readAt: "2026-12-26T10:00:00Z", completedCount: 0 } };
  a.tasks[0].blockedBy = [{ number: 7, status: "queued" }];
  const b = structuredClone(a);
  b.queue.readAt = "2026-12-26T11:00:00Z";
  assert.equal(siteSignature(a), siteSignature(b));
  b.tasks[0].blockedBy[0].status = "done";
  assert.notEqual(siteSignature(a), siteSignature(b));
});

test("model totals include spend for completed tasks without listing them", async () => {
  const data = structuredClone(snapshot);
  data.queue = { available: true, completedCount: 1 };
  data.tasks = data.tasks.filter((t) => t.status !== "done");
  const view = await render("#models", "#view", "innerHTML", data);
  assert.match(view, /opus-5-5/);
  assert.doesNotMatch(view, /#1 Задача 1/);
});

test("queue health does not invent an inactivity warning without movement data", async () => {
  const { applyQueueSnapshot } = await import("./snapshot.mjs");
  const source = structuredClone(snapshot);
  source.spend.perTask[2] = { ...source.spend.perTask[2], firstAt: "2026-12-26T01:00:00Z", lastAt: "2026-12-26T09:00:00Z" };
  const queue = { readAt: "2026-12-26T10:00:00Z", tasks: [{ id: 2, issue: 22, title: "Working", status: "in_progress", order: 1, labels: [], blockedBy: [] }] };
  const result = applyQueueSnapshot(source, queue, { includeIssueTitles: true, publicOutput: true });
  assert.doesNotMatch(JSON.stringify(result.health), /нет движения/);
});

test("issue queue snapshots omit private titles by default and do not fall back when missing", async () => {
  const { buildSnapshot, applyQueueSnapshot } = await import("./snapshot.mjs");
  const privateTitle = "Приватный заголовок клиента";
  const queue = { readAt: "2026-12-26T10:00:00Z", tasks: [{ id: 8, issue: 99, title: privateTitle, status: "queued", order: 2, labels: ["section:design"], pr: 7, blockedBy: [42] }] };
  const published = buildSnapshot({ tasks: snapshot.tasks, state: { accounts: [] }, queue });
  assert.doesNotMatch(JSON.stringify(published), new RegExp(privateTitle));
  assert.doesNotMatch(JSON.stringify(published.tasks), /blockedBy|\b42\b/);
  assert.deepEqual(Object.keys(published.tasks[0]).sort(), ["id", "issue", "order", "pr", "section", "status", "unknownDependency"]);
  assert.equal(published.tasks[0].section, "design");
  assert.equal(published.queue.readAt, queue.readAt);
  const local = buildSnapshot({ tasks: snapshot.tasks, state: { accounts: [] }, queue, includeIssueTitles: true });
  assert.equal(local.tasks[0].title, privateTitle);
  assert.deepEqual(local.tasks[0].blockedBy, [42]);
  const ambiguous = { ...queue, tasks: [{ ...queue.tasks[0], labels: ["section:design", "section:fix"] }] };
  assert.equal(buildSnapshot({ tasks: [], state: { accounts: [] }, queue: ambiguous }).tasks[0].section, "unassigned");
  const unlabeled = { ...queue, tasks: [{ ...queue.tasks[0], labels: ["area:design"] }] };
  assert.equal(buildSnapshot({ tasks: [], state: { accounts: [] }, queue: unlabeled }).tasks[0].section, "unassigned");
  unlabeled.tasks[0].labels.push("section:design");
  assert.equal(buildSnapshot({ tasks: [], state: { accounts: [] }, queue: unlabeled }).tasks[0].section, "design");
  const missing = buildSnapshot({ tasks: snapshot.tasks, state: { accounts: [] }, queue: null });
  assert.deepEqual(missing.tasks, []);
  assert.equal(missing.queue.available, false);
  const withDone = { ...queue, tasks: [...queue.tasks, { id: 9, issue: 42, title: "done private", status: "done", order: 3, labels: [], pr: null, blockedBy: [] }] };
  const publicWithDone = buildSnapshot({ tasks: [], state: { accounts: [] }, queue: withDone });
  assert.equal(publicWithDone.tasks.length, 1);
  assert.equal(publicWithDone.queue.completedCount, 1);
  assert.equal(buildSnapshot({ tasks: [], state: { accounts: [] }, queue: withDone, includeIssueTitles: true }).tasks.length, 2);
  const passedIn = buildSnapshot({ tasks: snapshot.tasks, state: { accounts: [] }, plan: [privateTitle], merges: [{ title: privateTitle }] });
  const safe = applyQueueSnapshot(passedIn, queue);
  assert.doesNotMatch(JSON.stringify(safe), new RegExp(privateTitle));
  assert.doesNotMatch(JSON.stringify(safe.tasks), /blockedBy|\b42\b/);
  const allowed = applyQueueSnapshot(passedIn, queue, { includeIssueTitles: true, publicOutput: true });
  assert.equal(allowed.tasks[0].title, privateTitle);
  assert.deepEqual(allowed.tasks[0].blockedBy, [{ number: 42, status: "missing" }]);
  assert.deepEqual(Object.keys(allowed.tasks[0]).sort(), ["blockedBy", "id", "issue", "section", "status", "title", "unknownDependency"]);
  const disabled = applyQueueSnapshot(passedIn, queue, { publicOutput: true });
  assert.deepEqual(Object.keys(disabled.tasks[0]).sort(), ["id", "issue", "section", "status", "unknownDependency"]);
  const allowedWithDone = applyQueueSnapshot(passedIn, withDone, { includeIssueTitles: true, publicOutput: true });
  assert.deepEqual(allowedWithDone.tasks[0].blockedBy, [{ number: 42, status: "done" }]);
  assert.match(await render("#section-design", "#view", "innerHTML", allowedWithDone), /#42[^<]*закрыта/);
});

test("queue dependencies distinguish known issues, completed files and unknown tasks without leaking identifiers", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { writeQueueSnapshot, readQueueSnapshot } = await import("./progress-queue.mjs");
  const { applyQueueSnapshot } = await import("./snapshot.mjs");
  const dir = mkdtempSync(join(tmpdir(), "progress-dependency-"));
  try {
    const base = { status: "queued", order: 1, labels: [] };
    writeQueueSnapshot({ dir, tasks: [
      { ...base, id: 1, issue: 101, title: "First", depends: [2, 3, 812345] },
      { ...base, id: 2, issue: 202, title: "Open" },
      { ...base, id: 3, status: "done", title: "Completed file" },
    ] });
    const queue = readQueueSnapshot(dir);
    assert.deepEqual(queue.tasks[0].blockedBy, [202]);
    assert.equal(queue.tasks[0].unknownDependency, true);
    const publicView = applyQueueSnapshot(snapshot, queue, { includeIssueTitles: true, publicOutput: true });
    assert.equal(publicView.tasks[0].unknownDependency, true);
    assert.doesNotMatch(JSON.stringify(publicView), /812345|Completed file/);
    const closedOnly = [{ ...base, id: 1, issue: 101, title: "First", depends: [3] }, { ...base, id: 3, status: "done" }];
    writeQueueSnapshot({ dir, tasks: closedOnly });
    assert.equal(readQueueSnapshot(dir).tasks[0].unknownDependency, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("closed not-planned issues do not count as completed tasks", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { writeQueueSnapshot, readQueueSnapshot } = await import("./progress-queue.mjs");
  const { issueToTask } = await import("./issue-queue.mjs");
  const { applyQueueSnapshot } = await import("./snapshot.mjs");
  const dir = mkdtempSync(join(tmpdir(), "progress-cancelled-"));
  try {
    const closed = issueToTask({ number: 7, title: "Not planned", body: "", state: "closed", state_reason: "not_planned", labels: [] });
    writeQueueSnapshot({ dir, tasks: [closed] });
    const view = applyQueueSnapshot(snapshot, readQueueSnapshot(dir), { publicOutput: true });
    assert.equal(view.queue.completedCount, 0);
    assert.deepEqual(view.tasks, []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the dispatcher queue snapshot stores only allowed fields with private permissions", async () => {
  const { mkdtempSync, readFileSync, statSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { writeQueueSnapshot, readQueueSnapshot } = await import("./progress-queue.mjs");
  const dir = mkdtempSync(join(tmpdir(), "progress-queue-"));
  writeQueueSnapshot({ dir, now: new Date("2026-12-26T10:00:00Z"), tasks: [{ id: 8, issue: 99, title: "private title", status: "queued", order: 2, depends: [9], labels: ["section:design"], body: "private body", comments: ["private comment"] }, { id: 9, issue: 42, title: "other", status: "done", order: 3 }], prs: [{ number: 7, taskId: 8 }] });
  const snapshot = readQueueSnapshot(dir);
  assert.equal(snapshot.readAt, "2026-12-26T10:00:00.000Z");
  assert.deepEqual(snapshot.tasks[0], { id: 8, issue: 99, title: "private title", status: "queued", order: 2, labels: ["section:design"], pr: 7, blockedBy: [42], unknownDependency: false });
  const file = join(dir, "progress-queue.json");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.doesNotMatch(readFileSync(file, "utf8"), /private body|private comment/);
  const { writeFileSync } = await import("node:fs");
  writeFileSync(file, JSON.stringify({ readAt: "2026-12-26T10:00:00Z", tasks: [{ id: 8, labels: "invalid" }] }));
  assert.equal(readQueueSnapshot(dir), null);
});

test("an issue deliberately in backlog is shown as not started", async () => {
  const { mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { writeQueueSnapshot, readQueueSnapshot } = await import("./progress-queue.mjs");
  const dir = mkdtempSync(join(tmpdir(), "progress-backlog-"));
  writeQueueSnapshot({ dir, tasks: [{ id: 8, issue: 99, title: "task", status: "blocked", order: 2, labels: ["status:backlog"] }] });
  assert.equal(readQueueSnapshot(dir).tasks[0].status, "backlog");
});

test("queue tabs show only their open tasks in dispatch order and explain dependencies", async () => {
  const data = structuredClone(snapshot);
  data.queue = { available: true, readAt: "2026-12-26T10:00:00Z" };
  data.tasks = [
    task(11, "queued", 1, "nexeloq", { issue: 111, section: "design", order: 20, blockedBy: [142, 188], unknownDependency: true }),
    task(12, "blocked", 1, "nexeloq", { issue: 112, section: "design", order: 10, blockedReason: "Ждёт ответа владельца" }),
    task(13, "queued", 1, "nexeloq", { issue: 113, section: "fix", order: 1 }),
    task(14, "done", 1, "nexeloq", { issue: 142, section: "design", order: 1 }),
  ];
  const view = await render("#section-design", "#view", "innerHTML", data);
  assert.match(view, /Новый дизайн/);
  assert.match(view, /Починить то, что сломано/);
  assert.match(view, /Новый функционал/);
  assert.match(view, /Автоматизация/);
  assert.match(view, /Без раздела/);
  assert.match(view, /Приоритет очереди; запуск зависит от слотов и зависимостей/);
  assert.ok(view.indexOf("#112 Задача 12") < view.indexOf("#111 Задача 11"));
  assert.doesNotMatch(view, /#113 Задача 13|#142 Задача 14/);
  assert.match(view, /Ждёт ответа владельца/);
  assert.match(view, /Ждёт другую задачу/);
  assert.match(view, /#142[^<]*закрыта/);
  assert.doesNotMatch(view, /ждёт #142/);
  assert.match(view, /#188[^<]*нет в снимке/);
  assert.match(view, /Данные очереди на/);
  assert.doesNotMatch(view, /Nexeloq|Groshly/);
  const detail = await render("#task-11", "#view", "innerHTML", data);
  assert.match(detail, /Новый дизайн/);
  assert.doesNotMatch(detail, /Nexeloq|Этап 1/);
  const overview = await render("#overview", "#view", "innerHTML", data);
  assert.match(overview, /Починить то, что сломано/);
  assert.match(overview, /#113 Задача 13/);
  assert.doesNotMatch(overview, /#142 Задача 14/);
  data.queue = { available: false, readAt: null };
  data.tasks = [];
  assert.match(await render("#tasks", "#view", "innerHTML", data), /Нет данных очереди/);
});

test("overview shows done-of-total and no stage goal line", async () => {
  const view = await render("#overview");
  assert.match(view, /Текущее состояние<span class="r">готово 1/);
  assert.doesNotMatch(view, /Задач этапа:/);
  assert.equal((view.match(/готово \d+/g) ?? []).length, 1);
  assert.doesNotMatch(view, /готово 1 из 3/);
  assert.match(view, /brand\/claude\.svg/);
  assert.match(view, /brand\/codex\.svg/);
  assert.doesNotMatch(view, /Цель этапа/);
  assert.doesNotMatch(html, /Nexeloq · Groshly/);
  assert.match(view, /Codex · gpt 6\.2-sol/);
  assert.doesNotMatch(view, /Расход в T3 Code за 30 дней/);
  assert.doesNotMatch(view, /Влито в main/);
  assert.doesNotMatch(view, /pull\/144/);
  assert.match(await render("#task-2"), /Влито в main[^]*pull\/144/);
  assert.match(view, /href="#status-overview-in_progress"/);
  assert.match(await render("#status-overview-in_progress"), /class="back" href="#overview"/);
});

test("status view lists tasks with models and money, models rail scrolls", async () => {
  const view = await render("#status-s1-in_progress");
  assert.match(view, /1 из 2/);
  assert.match(view, /class="rail"/);
  assert.match(view, /Claude · sonnet-5-5 \$4/);
  assert.match(view, /в деньгах \(API\): <b>\$5/);
});

test("models tab aggregates spend per model", async () => {
  const view = await render("#models");
  assert.match(view, /sonnet-5-5/);
  assert.match(view, /<td>Claude · sonnet-5-5<\/td><td class="n">\$8<\/td>/);
  assert.match(view, /Координация/);
});

test("spend summary separates attributable and T3-only amounts and reports unknown prices", async () => {
  const data = structuredClone(snapshot);
  data.spend.reconciliation = { sinceDay: "2026-09-14", untilDay: "2026-12-12", readAt: "2026-12-12T10:00:00Z", tasksUsd: 4, coordinationUsd: 1,
    unassignedUsd: 2, otherUsd: 3, missingUsd: 5, excessUsd: 1, totalUsd: 15, t3TotalUsd: 14,
    models: { "unpriced-example": { localUsd: 0, t3Usd: null, tokens: 70, priceStatus: "unknown" } } };
  const view = await render("#spend", "#view", "innerHTML", data);
  assert.match(view, /На задачи[^]*\$4/);
  assert.match(view, /Координация[^]*\$1/);
  assert.match(view, /Не привязано[^]*\$2/);
  assert.match(view, /Другие проекты[^]*\$3/);
  assert.match(view, /Не подтверждено местными журналами[^]*\$5/);
  assert.match(view, /Всего T3[^]*\$14/);
  assert.match(view, /T3 прочитан[^]*Местные журналы прочитаны/);
  assert.match(view, /unpriced-example[^]*70[^]*без цены/);
});

test("the 90-day T3 total remains visible when local reconciliation is unavailable", async () => {
  const data = structuredClone(snapshot);
  data.spend.reconciliation = null;
  data.spend.reconciliationError = "История расходов неполна";
  data.spend.t3Period = { sinceDay: "2026-09-14", untilDay: "2026-12-12", totalUsd: 42, readAt: "2026-12-12T12:00:00Z" };
  const view = await render("#spend", "#view", "innerHTML", data);
  assert.match(view, /Всего T3[^]*\$42/);
  assert.match(view, /История расходов неполна/);
});

test("the reconciliation names its real period and its tables scroll inside the card", async () => {
  const data = structuredClone(snapshot);
  data.spend.reconciliationError = "Нет сводки T3 за неделю и дольше";
  data.spend.reconciliation = { sinceDay: "2026-12-06", untilDay: "2026-12-12", readAt: "2026-12-12T10:00:00Z", tasksUsd: 4, coordinationUsd: 0, unassignedUsd: 0, otherUsd: 0,
    missingUsd: 0, excessUsd: 0, totalUsd: 4, byTask: {}, undated: [], models: { "claude-opus-5-6": { localUsd: 4, t3Usd: 4, tokens: 70, t3Tokens: 70 } } };
  const view = await render("#spend", "#view", "innerHTML", data);
  assert.match(view, /Сверка расходов за 7 дней/);
  assert.match(view, /Показана последняя сверка[^<]*Нет сводки T3/);
  const tables = view.match(/<table/g).length;
  assert.equal(view.match(/<div class="scroll"><table/g).length, tables);
  data.spend.reconciliation = null;
  data.spend.t3Period = { sinceDay: "2026-12-12", untilDay: "2026-12-12", totalUsd: 42 };
  assert.match(await render("#spend", "#view", "innerHTML", data), /Сверка расходов за 1 день/);
});

test("site and digest built from one snapshot show the same total and status counts", async () => {
  const { renderOwnerDigest } = await import("./digest-html.mjs");
  const text = (h) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const site = text(await render("#overview"));
  const mail = text(renderOwnerDigest({ tasks: snapshot.tasks, state: { perTask: snapshot.spend.perTask, accounts: [] } }).html);
  assert.match(site, /Текущее состояние готово 1/);
  assert.match(mail, /Всего задач двух проектов: 4/);
  assert.match(site, /В работе 1\b/);
  assert.match(site, /Не начаты 2\b/);
  assert.match(mail, /Проверено на проде 1\b/);
  assert.match(mail, /Всего задач[^]*Открытые задачи 3/);
});

test("tasks view lists both projects together with project badge and origin", async () => {
  snapshot.tasks[2].origin = "agent";
  snapshot.tasks[1].origin = "coordinator";
  const view = await render("#section-unassigned");
  assert.match(view, /alt="Nexeloq"/);
  assert.match(view, /alt="Groshly"/);
  assert.match(view, /Задача 3/);
  assert.match(view, /найдено исполнителем/);
  assert.match(view, /создана координатором/);
  assert.doesNotMatch(view, /Этап 2 · AI/);
  assert.match(await render("#groshly"), /Задача 3/);
});

test("limits distinguish unavailable measurements from measured zero", async () => {
  const view = await render("#limits");
  assert.match(view, /Неделя[^]*неизвестно/);
  assert.match(view, /5 часов[^]*<b>0%<\/b>/);
  assert.match(view, /Измерение не получено/);
});

test("the header identifies published snapshot freshness", async () => {
  const stamp = await render("#overview", "#stamp", "textContent");
  assert.match(stamp, /Последний опубликованный снимок от .*возраст \d+ ч/);
  assert.match(stamp, /Данные обновляются после публикации сайта/);
});

test("budget tab reads the snapshot report and supports older snapshots", async () => {
  const { buildSnapshot } = await import("./snapshot.mjs");
  assert.match(await render("#budget"), /нет данных о бюджете/);
  const tasks = snapshot.tasks.map((t) => t.id === 2 ? { ...t, tokenBudget: "1k" } : t);
  snapshot.budget = buildSnapshot({ tasks, state: { perTask: {
    1: { tokens: 1000, inputTokens: 800, outputTokens: 200, usd: 2, lastAt: "2026-12-10T00:00:00Z" },
    2: { tokens: 2000 },
  } } }).budget;
  try {
    const view = await render("#budget");
    assert.match(view, /2026-12-07/);
    assert.match(view, /80% \/ 20%/);
    assert.match(view, /#2 Задача 2/);
    assert.match(view, /2k tokens &gt; budget 1k/);
  } finally {
    delete snapshot.budget;
  }
});

test("limits show the two windows, source, expired reset and unknown quota", async () => {
  const { buildSnapshot } = await import("./snapshot.mjs");
  const { buildAccounts } = await import("./usage-collect.mjs");
  const { renderOwnerDigest } = await import("./digest-html.mjs");
  const accounts = buildAccounts({
    t3: { claude: {}, codexByInstance: {} },
    codex: { accounts: {} },
    config: {
      accounts: { "local-only-account": { label: "Codex Plus · Богдан", ownerReserve: { weeklyPct: 30, fiveHourPct: 30 } } },
      codexInstanceAccounts: { "local-only-profile": "local-only-account" },
    },
    codexQuotaReads: { "local-only-profile": {
      weeklyPct: 76, weeklyResetsAt: "2000-01-01T00:00:00Z",
      quotaSource: "codex-app-server-read", observedAt: "1999-12-31T23:59:00Z",
    } },
  });
  const state = { accounts };
  const data = buildSnapshot({ tasks: snapshot.tasks, state });
  assert.doesNotMatch(JSON.stringify(data), /local-only/);
  const view = await render("#limits", "#view", "innerHTML", data);
  assert.match(view, /Богдан[^]*codex-app-server-read/);
  assert.match(view, /Неделя[^]*76%[^]*сброс прошёл/);
  assert.match(view, /5 часов[^]*неизвестно/);
  assert.match(view, /Резерв недели 30%[^]*5 ч 30%/);
  const digest = renderOwnerDigest({ tasks: snapshot.tasks, state });
  assert.match(digest.html, /Богдан[^]*резерв недели 30% · 5 ч 30%/);
});

test("spend tab shows T3 window, providers and unpriced records apart from project logs", async () => {
  const view = await render("#spend");
  assert.match(view, /Расход в T3 Code за 30 дней[^]*13 нояб\. 2026 г\. — 12 дек\. 2026 г\./);
  assert.match(view, /<td>Codex<\/td><td class="n">\$99,57<\/td><td class="n">2<\/td>/);
  assert.match(view, /Записей без тарифа[^]*>2</);
  assert.match(view, /нижнюю оценку/);
  assert.match(view, /Журналы проекта ниже охватывают задачи и координацию Nexeloq и Groshly/);
  assert.doesNotMatch(view, /Период \(/);
  const zoned = JSON.parse(JSON.stringify(snapshot));
  zoned.spend.t3.timeZone = "Europe/Warsaw";
  assert.match(await render("#spend", "#view", "innerHTML", zoned), /Период \(Europe\/Warsaw\)/);
  const bare = JSON.parse(JSON.stringify(snapshot));
  bare.spend.t3 = null;
  assert.match(await render("#spend", "#view", "innerHTML", bare), /нет данных T3 Code/);
});

test("overview merged list tolerates snapshots without merges", async () => {
  const bare = JSON.parse(JSON.stringify(snapshot));
  delete bare.merges;
  assert.doesNotMatch(await render("#overview", "#view", "innerHTML", bare), /Влито в main/);
});

test("task card shows review share next to each model sum and no false zero", async () => {
  const data = JSON.parse(JSON.stringify(snapshot));
  data.tasks[0].status = "accepting";
  data.spend.perTask[1].modelDetails = {
    "claude-opus-5-5": { tokens: 1000, reviewUsd: 3 },
    "claude-sonnet-5-5": { tokens: 500, reviewUsd: 0 },
  };
  const view = await render("#task-1", "#view", "innerHTML", data);
  assert.match(view, /\$6 <span[^>]*>· ревью 50%<\/span>/);
  assert.match(view, /\$4 <span[^>]*>· ревью 0%<\/span>/);
  const missing = await render("#task-2");
  assert.match(missing, /· ревью —/);
  assert.doesNotMatch(missing, /ревью 0%/);
  const none = JSON.parse(JSON.stringify(snapshot));
  none.tasks[0].status = "accepting";
  delete none.spend.perTask[1].usdReview;
  assert.doesNotMatch(await render("#task-1", "#view", "innerHTML", none), /<div class="muted">Ревью<\/div><div class="big">0%/);
});

test("owner digest renders a blocked task instead of crashing", async () => {
  const { renderOwnerDigest } = await import("./digest-html.mjs");
  const task = { id: 1, title: "T1", project: "nexeloq", stage: 1, status: "blocked", origin: "owner", links: "", estimate: 0, depends: [], body: "" };
  const { html } = renderOwnerDigest({ tasks: [task], state: { perTask: {}, accounts: [] } });
  assert.ok(html.includes("Заблокированы"));
});

test("a snapshot replaced after the index was read is loaded from a fresh index", async () => {
  const nodes = {};
  const el = (id) => (nodes[id] ??= { innerHTML: "", textContent: "", value: "" });
  let reads = 0;
  const sandbox = {
    document: { querySelector: (s) => el(s) },
    location: { hash: "#overview" },
    window: { scrollTo() {} },
    fetch: async (u) => {
      if (u.endsWith("index.json")) return { json: async () => [{ file: reads++ ? "b.json" : "a.json", at: snapshot.at, usd: 15 }] };
      return u.endsWith("a.json") ? { ok: false, json: async () => { throw new SyntaxError("not found"); } } : { ok: true, json: async () => snapshot };
    },
    console,
  };
  sandbox.window.location = sandbox.location;
  vm.createContext(sandbox);
  vm.runInContext(script, sandbox);
  for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
  assert.match(el("#view").innerHTML, /готово 1/);
});

test("the owner digest names a failed checkout update, and says nothing when it is current", async () => {
  const { publicationNote } = await import("./digest-html.mjs");
  const now = new Date("2026-12-25T12:00:00Z");
  const at = "2026-12-25T10:00:00Z";
  const failed = publicationNote({ publishedAt: at, checkoutError: { ok: false, reason: "fetch: network", at } }, now);
  assert.match(failed, /Код публикации не обновлён: fetch: network/);
  assert.doesNotMatch(publicationNote({ publishedAt: at, checkoutError: null }, now), /Код публикации/);
});
