// Development-only: GitHub Issues as the work queue. Pure functions, no network
// and no model calls; the commands are in issues.mjs. Rules: docs/agents/ISSUES_WORKFLOW.md.

export const ARCHIVE_DAYS = 7;
export const AREAS = {
  design: "Внешний вид, тексты, телефон", functional: "Логика и новые функции", ads: "Реклама, сделки, ВП",
  crm: "Клиенты и переписка", finance: "Деньги Nexeloq", publications: "Публикации, каналы, боты",
  analytics: "Аналитика, ссылки, гипотезы", ai: "AI Posting и агенты", groshly: "Groshly", process: "Процесс разработки",
};
export const STATUSES = {
  new: ["Новая, ждёт свободного исполнителя", "d4c5f9"], "in-progress": ["В работе", "fbca04"],
  "needs-owner": ["Ждёт ответа владельца", "d93f0b"], merged: ["Код в main, ждёт стенда и прода", "bfd4f2"],
  backlog: ["Отложено, диспетчер не запускает", "e4e669"],
  "on-localhost": ["Есть на localhost", "1d76db"], "on-prod": ["Есть на проде, идёт проверка", "0e8a16"],
};
export const PRIORITIES = { high: ["Срочно", "b60205"], normal: ["Обычный", "ededed"], low: ["Не срочно", "f9f9f9"] };
export const COSTS = { "<5": "меньше $5", "5-20": "$5–20", "20-50": "$20–50", ">50": "больше $50" };
export const SECTIONS = { fix: "Починить то, что сломано", design: "Новый дизайн", feature: "Новый функционал", automation: "Автоматизация" };

export function labelSet() {
  return [
    ...Object.entries(AREAS).map(([k, d]) => ({ name: `area:${k}`, description: d, color: "c2e0c6" })),
    ...Object.entries(STATUSES).map(([k, [d, color]]) => ({ name: `status:${k}`, description: d, color })),
    ...Object.entries(PRIORITIES).map(([k, [d, color]]) => ({ name: `priority:${k}`, description: d, color })),
    ...Object.entries(SECTIONS).map(([k, description]) => ({ name: `section:${k}`, description, color: "c5def5" })),
    ...Object.entries(COSTS).map(([k, d]) => ({ name: `cost:${k}`, description: `Стоимость: ${d}`, color: "fef2c0" })),
    { name: "queue", description: "Правка из общей очереди", color: "5319e7" },
    { name: "manual", description: "Делает отдельный чат, диспетчер не запускает", color: "f7c6c7" },
    { name: "archived", description: `Сделано давно (закрыто больше ${ARCHIVE_DAYS} дней назад)`, color: "cfd3d7" },
    { name: "report", description: "Отчёт, пишет скрипт", color: "0052cc" },
  ];
}

const names = (issue) => (issue.labels ?? []).map((l) => (typeof l === "string" ? l : l.name));
export const labelValue = (issue, kind) => names(issue).find((n) => n.startsWith(`${kind}:`))?.slice(kind.length + 1) ?? null;
// Only Issues opened by the repository owner's account are work: an executor follows the
// text of an Issue, and in a public repository anybody can open one.
export const inQueue = (issue) => !issue.pull_request && issue.author_association === "OWNER" && names(issue).includes("queue");

// Replaces the one label of a kind and keeps all the others.
export const withLabel = (issue, kind, value) => [...names(issue).filter((n) => !n.startsWith(`${kind}:`)), ...(value ? [`${kind}:${value}`] : [])];

// An Issue made from a tasks/ file keeps that task id (branches, PR titles and
// spend already use it). A new Issue gets ISSUE_ID_BASE + its number: the numbers of
// the Issues repository start at 1 and would repeat the ids of old tasks.
export const ISSUE_ID_BASE = 20_000;
const field = (body, key) => new RegExp(`^<!-- ${key}: *(.*?) *-->`, "m").exec(body ?? "")?.[1] ?? null;
export const taskIdOf = (issue) => Number(field(issue.body, "task")) || ISSUE_ID_BASE + issue.number;
// PRs whose branch carries no task id, or the id of another task: `<!-- pr: 2624, 2628 -->`.
const prsNamed = (issue) => (field(issue.body, "pr") ?? "").match(/\d+/g)?.map(Number) ?? [];
// {[PR number]: task ids of all the Issues that name it}.
const namedBy = (rows, idOf) => {
  const out = new Map();
  for (const row of rows) for (const n of prsNamed(row)) out.set(n, [...(out.get(n) ?? []), idOf(row)]);
  return out;
};
// Open PRs for the dispatcher, once per task whose Issue names it.
export function withNamedTask(pulls, tasks) {
  const named = namedBy(tasks.filter((t) => t.issue), (t) => t.id);
  return pulls.flatMap((pr) => named.get(pr.number)?.map((taskId) => ({ ...pr, taskId })) ?? [pr]);
}

const WORKABLE = ["in_progress", "queued", "accepting"];
// Tasks connected by a shared open PR are one piece of work: at most one of them may
// build or finish it. Returns the ids to hold. A group holds all of them while any
// member is `busy`; otherwise one leader is free: started work first, then new work.
export function heldBySharedPr(tasks, prs, busy) {
  const byPr = new Map();
  for (const pr of prs) if (pr.number && pr.taskId) byPr.set(pr.number, [...(byPr.get(pr.number) ?? []), pr.taskId]);
  let groups = [];
  for (const ids of byPr.values()) {
    const linked = groups.filter((g) => ids.some((id) => g.has(id)));
    groups = [...groups.filter((g) => !linked.includes(g)), new Set([...ids, ...linked.flatMap((g) => [...g])])];
  }
  const rank = (t) => [WORKABLE.indexOf(t.status), t.stage ?? 9, t.order ?? 0, t.id];
  const held = new Set();
  for (const group of groups.filter((g) => g.size > 1)) {
    const members = tasks.filter((t) => group.has(t.id));
    const leader = members.some(busy) ? null : members.filter((t) => WORKABLE.includes(t.status))
      .sort((a, b) => rank(a).reduce((diff, value, i) => diff || value - rank(b)[i], 0))[0];
    for (const id of group) if (id !== leader?.id) held.add(id);
  }
  return held;
}
// {[task id]: {open, merged}} for the given Issues; a PR closed without a merge is left out.
export function prsOf(issues, pulls) {
  const named = namedBy(issues, taskIdOf);
  const byTask = new Map(issues.map((i) => [taskIdOf(i), { open: [], merged: [] }]));
  for (const pr of pulls) {
    if (pr.state !== "open" && !pr.merged_at) continue;
    for (const id of named.get(pr.number) ?? [prTaskId({ head: pr.head.ref, title: pr.title })]) {
      const row = byTask.get(id);
      // A new object for each Issue: sync adds the deploy targets to it.
      if (row) (pr.merged_at ? row.merged : row.open).push({ number: pr.number, sha: pr.merge_commit_sha, ...(pr.merged_at && { at: pr.merged_at }) });
    }
  }
  return byTask;
}

const TASK_STATUS = { new: "queued", "in-progress": "in_progress", "needs-owner": "blocked", merged: "accepting", "on-localhost": "accepting", "on-prod": "accepting" };
export function issueToTask(issue) {
  const status = labelValue(issue, "status");
  const area = labelValue(issue, "area");
  const ids = (field(issue.body, "depends") ?? "").match(/\d+/g) ?? [];
  const body = (issue.body ?? "").trim();
  return {
    id: taskIdOf(issue), issue: issue.number, issueRef: `${/github\.com\/([^/]+\/[^/]+)\/issues/.exec(issue.html_url ?? "")?.[1] ?? ""}#${issue.number}`, title: issue.title, area, labels: names(issue), body,
    project: area === "groshly" ? "groshly" : "nexeloq", stage: 1,
    order: { high: 0, normal: 1, low: 2 }[labelValue(issue, "priority")] ?? 1,
    // "manual": a separate chat works on it, so the dispatcher leaves it alone.
    status: issue.state === "closed" ? "done" : names(issue).includes("manual") ? "blocked" : TASK_STATUS[status] ?? "blocked",
    notPlanned: issue.state === "closed" && issue.state_reason === "not_planned",
    // Nothing to verify until the code has reached production.
    waitDeploy: issue.state === "open" && ["merged", "on-localhost"].includes(status),
    depends: ids.map(Number), links: "", estimate: 2, origin: "owner",
    raw: `#${taskIdOf(issue)} ${issue.title}\n\n${body}`,
  };
}

// Issues decide what is worked on. A task file only supplies finished work for
// `depends`; an open file without an Issue is returned in `missing`, never lost silently.
export function mergeQueue(issues, fileTasks) {
  const tasks = issues.filter(inQueue).map(issueToTask);
  const seen = new Map();
  for (const t of tasks) {
    if (seen.has(t.id)) throw new Error(`task ${t.id} is in Issues ${seen.get(t.id)} and ${t.issue}`);
    seen.set(t.id, t.issue);
  }
  const rest = fileTasks.filter((t) => !seen.has(t.id));
  return { tasks: [...tasks, ...rest.filter((t) => t.status === "done")], missing: rest.filter((t) => t.status !== "done") };
}

// Task id of an open PR: head r<id>-*, v<id>-*, task-<id>-* (optionally under
// a prefix such as t3/), t3/<id>-*, or a title starting with R<id>/V<id>.
export const TITLE_ID = /^(?:R|V|Task |Задача )(\d+)\b/;
export function prTaskId(pr) {
  if (pr.taskId) return pr.taskId;
  // t3/<id>-* without a letter is what a thread's own worktree names its branch.
  const head = /^(?:(?:[\w.-]+\/)?(?:r|v|task-|verify-)|t3\/)(\d+)-/i.exec(pr.head ?? "")?.[1];
  return Number(head ?? TITLE_ID.exec(pr.title ?? "")?.[1]) || null;
}

// Which running apps must contain a commit before the change is live there.
// Only folders known to ship nothing are left out: any other file (a lockfile, a
// Dockerfile) may change every app.
const NOT_SHIPPED = /^(docs|tools|tasks|\.github|\.claude|\.codex|scripts\/(qa|dev|quality|ai))\/|^[^/]+\.md$/;
export function deployTargets(files) {
  const out = new Set();
  for (const f of files) {
    if (NOT_SHIPPED.test(f)) continue;
    if (/^packages\//.test(f)) out.add("api").add("web");
    else if (/^apps\/api\//.test(f)) out.add("api");
    else if (/^apps\/web\//.test(f)) out.add("web");
    else if (/^(products\/finance|apps\/standalone\/finance)\//.test(f)) out.add("groshly");
    else return ["api", "web", "groshly"];
  }
  return [...out];
}

// Next status of an Issue from facts only. `contains(place, sha)` answers true,
// false or null (unknown); an unknown answer never moves an Issue forward.
export function nextStatus({ status, open, merged, contains }) {
  if (!["merged", "on-localhost"].includes(status) || open.length || !merged.length) return null;
  const everywhere = (check) => merged.every((pr) => check(pr) === true);
  if (everywhere((pr) => pr.targets.every((t) => contains(t, pr.sha) === true))) return "on-prod";
  if (status === "merged" && everywhere((pr) => contains("localhost", pr.sha))) return "on-localhost";
  return null;
}

export function toArchive(issues, now = Date.now(), days = ARCHIVE_DAYS) {
  return issues.filter((i) => inQueue(i) && i.state === "closed" && !names(i).includes("archived") && now - Date.parse(i.closed_at) > days * 86_400_000);
}

// Coordination is not recorded per task, so its part is an estimate: the task's
// own spend times the overall share of the last days.
export function costOf(row, recent, rounds = 0) {
  if (!row?.usd) return null;
  const review = row.usdReview ?? 0;
  const coordination = recent?.devUsd > 0 ? row.usd * (recent.coordUsd / recent.devUsd) : 0;
  return { total: row.usd + coordination, work: row.usd - review, review, coordination, rounds };
}
const usd = (n) => `$${n.toFixed(2)}`;
export const costLabel = ({ total }) => (total < 5 ? "<5" : total < 20 ? "5-20" : total <= 50 ? "20-50" : ">50");
export const costLine = (c) => `стоимость ${usd(c.total)}, работа ${usd(c.work)}, ревью ${usd(c.review)}, координация ${usd(c.coordination)} (оценка), раундов ревью ${c.rounds}`;

const TIME = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Warsaw", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
export const when = (at) => (at ? TIME.format(new Date(at)) : "—");

// The text of the pinned report Issue. `times` is {[number]: {localhost, prod}}.
export function reportBody({ issues, times = {}, costs = {}, missing = [], migrations = [], prs, repo, now = Date.now(), days = ARCHIVE_DAYS }) {
  const queue = issues.filter((i) => inQueue(i) && !names(i).includes("archived"));
  const by = (...s) => queue.filter((i) => i.state === "open" && s.includes(labelValue(i, "status")));
  const done = queue.filter((i) => i.state === "closed" && i.state_reason !== "not_planned");
  const cell = (s) => String(s).replaceAll("|", "\\|");
  const table = (rows, empty) => rows.length
    ? ["| Правка | localhost | Прод | Стоимость |", "|---|---|---|---|", ...rows.map((i) =>
      `| #${i.number} ${cell(i.title)} | ${when(times[i.number]?.localhost)} | ${when(times[i.number]?.prod)} | ${costs[i.number] ? usd(costs[i.number].total) : "—"} |`)].join("\n")
    : empty;
  const list = (rows, empty, note = () => "") => (rows.length ? rows.map((i) => `- #${i.number} ${i.title}${note(i)}`).join("\n") : empty);
  // Merged by its status, but no PR is linked: sync can never move it.
  const unlinked = by("merged", "on-localhost").filter((i) => prs?.get(taskIdOf(i))?.merged.length === 0);
  const why = (i) => {
    const open = prs.get(taskIdOf(i)).open.map((pr) => pr.number);
    return open.length ? `: PR ${open.join(", ")} ещё открыт, его надо влить` : ": допишите в текст Issue строку `<!-- pr: N -->`";
  };
  const link = (text, q) => `[${text}](https://github.com/${repo}/issues?q=${encodeURIComponent(q)})`;
  const expensive = queue.filter((i) => costs[i.number]).sort((a, b) => costs[b.number].total - costs[a.number].total).slice(0, 10);
  const share = (c) => `${Math.round((100 * (c.coordination + c.review)) / c.total)}%`;
  return [
    `Обновлено ${when(now)}. Пишет скрипт, без AI.`,
    `${link("В работе", "is:open label:queue label:status:in-progress")} · ${link("Все текущие", "is:open label:queue")} · ${link("Сделано давно", "is:closed label:archived")}`,
    "## Ждут вас", list(by("needs-owner"), "Ничего."),
    ...(unlinked.length ? ["## Влитый PR не найден", "Статус сам не сдвинется.", list(unlinked, "", why)] : []),
    `## Сделано за ${days} дней`, table(done, "Пока ничего."),
    "## Уже на проде, идёт проверка", table(by("on-prod"), "Ничего."),
    "## На localhost", table(by("on-localhost"), "Ничего."),
    "## Код готов, ждёт localhost", list(by("merged"), "Ничего."),
    "## В работе", list(by("in-progress"), "Ничего."),
    "## Миграции: не добавлены на localhost автоматически", migrations.length ? migrations.map((m) => `- #${m.issue}, PR ${m.pr}`).join("\n") : "Ничего.",
    `## В очереди: ${by("new").length}`, `## Отложено: ${by("backlog").length}`,
    "## Самые дорогие", expensive.length
      ? ["| Правка | Стоимость | Ревью и координация |", "|---|---|---|", ...expensive.map((i) => `| #${i.number} ${cell(i.title)} | ${usd(costs[i.number].total)} | ${share(costs[i.number])} |`)].join("\n")
      : "Нет данных.",
    ...(missing.length ? [`## Задачи без Issue: ${missing.length}`, "Не запускаются, пока для них нет Issue.", missing.map((t) => `- ${t.id} ${t.title}`).join("\n")] : []),
  ].join("\n\n");
}
