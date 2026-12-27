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

test("overview shows done-of-total and no stage goal line", async () => {
  const view = await render("#overview");
  assert.match(view, /Текущее состояние<span class="r">готово 1 из 4/);
  assert.doesNotMatch(view, /Задач этапа:/);
  assert.equal((view.match(/готово \d+ из \d+/g) ?? []).length, 1);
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
  const view = await render("#status-s1-done");
  assert.match(view, /1 из 3/);
  assert.match(view, /class="rail"/);
  assert.match(view, /Claude · opus-5-5 \$6/);
  assert.match(view, /в деньгах \(API\): <b>\$10/);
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

test("site and digest built from one snapshot show the same total and status counts", async () => {
  const { renderOwnerDigest } = await import("./digest-html.mjs");
  const text = (h) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const site = text(await render("#overview"));
  const mail = text(renderOwnerDigest({ tasks: snapshot.tasks, state: { perTask: snapshot.spend.perTask, accounts: [] } }).html);
  assert.match(site, /Текущее состояние готово 1 из 4/);
  assert.match(mail, /Всего задач двух проектов: 4/);
  for (const [label, n] of [["Проверено на проде", 1], ["В работе", 1], ["Ожидают реализации", 2]]) {
    assert.match(site, new RegExp(`${label} ${n}\\b`));
    assert.match(mail, new RegExp(`${label} ${n}\\b`));
  }
  assert.match(mail, /Всего задач[^]*Все задачи 1\/4/);
});

test("tasks view lists both projects together with project badge and origin", async () => {
  snapshot.tasks[2].origin = "agent";
  snapshot.tasks[1].origin = "coordinator";
  const view = await render("#tasks");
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
  assert.match(el("#view").innerHTML, /готово 1 из 4/);
});

test("the owner digest names a failed checkout update, and says nothing when it is current", async () => {
  const { publicationNote } = await import("./digest-html.mjs");
  const now = new Date("2026-12-25T12:00:00Z");
  const at = "2026-12-25T10:00:00Z";
  const failed = publicationNote({ publishedAt: at, checkoutError: { ok: false, reason: "fetch: network", at } }, now);
  assert.match(failed, /Код публикации не обновлён: fetch: network/);
  assert.doesNotMatch(publicationNote({ publishedAt: at, checkoutError: null }, now), /Код публикации/);
});
