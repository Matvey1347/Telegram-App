import { quotaWindowCurrent, quotaWindowFresh } from "./limits-policy.mjs";
// Development-only: the owner's progress email. Dark cards built from tables
// and inline styles only, so Gmail (web and phone) renders it as designed.
// Data: tasks/*.md, the collected limit state and optional deploy notes.

const C = {
  page: "#0f0f10",
  card: "#212121",
  border: "#3a3a3a",
  text: "#f2f2f2",
  soft: "#d8d8d8",
  muted: "#9a9a9a",
  line: "#3a3a3a",
  track: "#2e2e2e",
  green: "#4caf5a",
  blue: "#5b9bd5",
  amber: "#d4a056",
  gray: "#a4a9b8",
  red: "#e05a4f",
};
import { LOGOS, SITE_URL } from "./snapshot.mjs";

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif";

export const STATUS_VIEW = {
  done: { label: "Проверено на проде", color: C.green },
  accepting: { label: "На проде, идёт проверка агентом", color: C.blue },
  in_progress: { label: "В работе", color: C.amber },
  queued: { label: "Ожидают реализации", color: C.gray },
  backlog: { label: "В бэклоге", color: C.gray },
  manual: { label: "Выполняется вручную", color: C.red },
  blocked: { label: "Заблокированы, нужен ответ владельца", color: C.red },
};
const ORDER = ["done", "accepting", "in_progress", "queued", "backlog", "blocked", "manual"];
const STAGE_VIEW = {
  1: { name: "Этап 1", goal: "Починить то, что уже сломано" },
  2: { name: "Этап 2", goal: "Новый функционал" },
  3: { name: "Этап 3", goal: "AI-автоматизация" },
};
const PROJECT_VIEW = { nexeloq: "Nexeloq", groshly: "Groshly" };
// Gmail send tools drop remote images, so the digest command switches logos to
// inline attachments (cid:att0 / cid:att1, see INLINE_LOGOS).
export const INLINE_LOGOS = { nexeloq: "cid:att0", groshly: "cid:att1" };
let logoSrc = LOGOS;
const logo = (p, size = 22) =>
  `<img src="${logoSrc[p]}" width="${size}" height="${size}" alt="" style="border-radius:${Math.round(size / 4)}px;vertical-align:middle;margin-right:8px">`;
const usd = (n) => `$${(n ?? 0) < 10 ? (Math.round((n ?? 0) * 100) / 100).toFixed(2) : Math.round(n).toLocaleString("en-US")}`;
const link = (hash, text, color = C.blue) => `<a href="${SITE_URL}#${hash}" style="color:${color};text-decoration:none">${text}</a>`;
const shortModel = (m) => m.replace(/^claude-/, "").replace(/-(\d)-(\d)$/, " $1.$2");

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const r1 = (n) => Math.round(n * 10) / 10;
const countBy = (list) => Object.fromEntries(ORDER.map((s) => [s, list.filter((t) => t.status === s).length]));

// Font family and line height are set once on the outer cell and inherited,
// which keeps the email small enough for Gmail not to clip it.
const txt = (size, color, weight = 400, extra = "") =>
  `font-size:${size}px;color:${color}${weight !== 400 ? `;font-weight:${weight}` : ""}${extra ? `;${extra}` : ""}`;

function card(inner, extra = "") {
  return `<tr><td style="padding:0 0 16px 0"><table width="100%" cellspacing="0" cellpadding="0" bgcolor="${C.card}" style="background:${C.card};border:1px solid ${C.border};border-radius:16px;${extra}"><tr><td style="padding:22px 22px 20px 22px">${inner}</td></tr></table></td></tr>`;
}

const title = (text, right = "") =>
  `<table width="100%" cellspacing="0" cellpadding="0"><tr><td style="${txt(20, C.text, 700)}">${text}</td>${right ? `<td align="right" style="${txt(20, C.green, 700)};white-space:nowrap">${right}</td>` : ""}</tr></table>`;

// Segmented bar: one cell per non-empty part, rounded at both ends.
export function bar(parts, height = 14) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  const shown = parts.filter((p) => p.value > 0);
  if (!total || !shown.length)
    return `<table width="100%" cellspacing="0" cellpadding="0" style="margin:16px 0 10px"><tr><td bgcolor="${C.track}" style="background:${C.track};height:${height}px;border-radius:${height / 2}px;font-size:0;line-height:0">&nbsp;</td></tr></table>`;
  const cells = shown
    .map((p, i) => {
      const radius = [
        i === 0 ? height / 2 : 0,
        i === shown.length - 1 ? height / 2 : 0,
      ];
      return `<td width="${((p.value / total) * 100).toFixed(2)}%" bgcolor="${p.color}" style="height:${height}px;font-size:0;border-radius:${radius[0]}px ${radius[1]}px ${radius[1]}px ${radius[0]}px">&nbsp;</td>`;
    })
    .join("");
  return `<table width="100%" cellspacing="0" cellpadding="0" style="margin:16px 0 10px;border-collapse:separate"><tr>${cells}</tr></table>`;
}

const dotRow = (color, label, value, note = "") =>
  `<tr><td width="24" valign="top" style="padding:5px 0;font-size:16px;color:${color}">●</td><td style="padding:6px 0;${txt(16, C.soft)}">${label}${note ? `<div style="${txt(13, C.muted)}">${note}</div>` : ""}</td><td align="right" valign="top" style="padding:6px 0;${txt(16, C.text, 700)};white-space:nowrap">${value}</td></tr>`;

const rows = (inner) => `<table width="100%" cellspacing="0" cellpadding="0">${inner}</table>`;
const divider = `<div style="height:1px;background:${C.line};margin:14px 0 16px;font-size:0;line-height:0">&nbsp;</div>`;

function statusParts(list) {
  const c = countBy(list);
  return ORDER.map((s) => ({ value: c[s], color: STATUS_VIEW[s].color }));
}

function stagePath(tasks, current) {
  const cell = (s) => {
    const list = tasks.filter((t) => String(t.stage) === String(s));
    const active = String(s) === String(current);
    const border = active ? C.green : C.border;
    return `<td width="30%" valign="top" style="border:1px solid ${border};border-radius:12px;padding:12px 14px">
<div style="${txt(12, active ? C.green : C.muted, 700, "text-transform:uppercase;letter-spacing:.5px")}">${STAGE_VIEW[s].name}${active ? " · сейчас" : ""}</div>
<div style="${txt(15, active ? C.text : C.soft, 600)};margin-top:4px">${STAGE_VIEW[s].goal}</div>
<div style="${txt(13, C.muted)};margin-top:4px">Задач этапа: ${list.length}</div>
${bar(statusParts(list), 8)}</td>`;
  };
  return `<table width="100%" cellspacing="0" cellpadding="0"><tr>${[1, 2, 3].map((s) => (s > 1 ? `<td width="5%" align="center" style="${txt(22, C.muted)}">→</td>` : "") + cell(s)).join("")}</tr></table>`;
}

function stateCard(tasks, queue = null) {
  const c = countBy(tasks);
  if (queue) c.done = queue.completedCount ?? 0;
  const body = ORDER.map((s) => dotRow(STATUS_VIEW[s].color, STATUS_VIEW[s].label, c[s])).join("");
  return card(`${title("Текущее состояние", `готово ${queue?.completedCount ?? c.done} из ${tasks.length + (queue?.completedCount ?? 0)}`)}
${bar(statusParts(tasks))}${rows(body)}${divider}
<div style="${txt(14, C.muted)}">${queue ? "Открытых задач" : "Всего задач двух проектов"}: ${tasks.length}.</div>`);
}

// Who created a non-owner task: "создана координатором" / "найдено исполнителем".
const ORIGIN_NOTE = { coordinator: "создана координатором", agent: "найдено исполнителем" };
const originNote = (t) => (ORIGIN_NOTE[t.origin] ? ` · ${ORIGIN_NOTE[t.origin]}` : "");

// One list of every task of both projects; the project is a logo and a name on each row.
function allTasksCard(tasks, spendByTask, queue = null) {
  const list = tasks.filter((t) => t.status !== "done");
  if (!list.length) return "";
  const c = countBy(list);
  const summary = ORDER.filter((s) => c[s]).map((s) => dotRow(STATUS_VIEW[s].color, STATUS_VIEW[s].label, c[s])).join("");
  const items = list
    .map((t) => {
      const sp = spendByTask?.[t.id];
      const spend = sp?.usd >= 0.01 ? ` · ${usd(sp.usd)}` : "";
      return `<tr><td width="18" valign="top" style="padding:4px 0;font-size:11px;color:${STATUS_VIEW[t.status].color}">●</td><td style="padding:4px 0;${txt(14, C.soft)}">${queue ? "" : logo(t.project, 14)}${link(`task-${t.id}`, `#${t.issue ?? t.id} ${esc(t.title)}`, C.soft)}<div style="${txt(12, C.muted)}">${queue ? "" : `${PROJECT_VIEW[t.project]} · ${STAGE_VIEW[t.stage].name} · `}${STATUS_VIEW[t.status].label.toLowerCase()}${originNote(t)}${t.links ? ` · ${esc(t.links)}` : ""}${spend}</div></td></tr>`;
    })
    .join("");
  return card(`${title("Открытые задачи", `${list.length}`)}
${bar(statusParts(list))}${rows(summary)}${divider}${rows(items)}`);
}

const fmtDate = (iso) =>
  iso ? new Date(iso).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

function limitRow(a, dayDelta, now) {
  const minFree = a.minFreeWeeklyPct ?? 10;
  const used = a.weeklyPct;
  const stale = !quotaWindowCurrent(a, "weekly", now);
  const color = a.blocked ? C.gray : a.skippedUntil ? C.red : used === undefined ? C.gray : used >= 100 - minFree ? C.red : used >= 70 ? C.amber : C.green;
  const fill = stale || used === undefined ? 0 : Math.min(100, used);
  const parts = [
    { value: fill, color },
    { value: Math.max(0, 100 - minFree - fill), color: C.track },
    { value: minFree, color: "#5a3a3a" },
  ];
  const nowMs = now.getTime();
  const age = nowMs - Date.parse(a.observedAt);
  const window = (key, label) => {
    const pct = a[`${key}Pct`];
    const reset = a[`${key}ResetsAt`];
    const status = Date.parse(reset) <= nowMs ? "сброс прошёл" : !Number.isFinite(pct) ? "неизвестно"
      : age >= 0 && age <= 3_600_000 ? "свежее" : "устарело";
    return `${label} ${pct === undefined ? "—" : pct + "%"} · ${status} · сброс ${fmtDate(reset)}`;
  };
  const windows = [window("weekly", "Неделя"), window("fiveHour", "5 ч")];
  if (a.fableWeeklyPct !== undefined) windows.push(window("fableWeekly", "Fable"));
  const reserve = a.weeklyReserveLabel ?? `${minFree}%`;
  const fiveHour = a.evening ? ` · 5 ч ${a.evening.minFreeFiveHourPct}% с ${a.evening.from} до ${a.evening.to}`
    : a.minFreeFiveHourPct ? ` · 5 ч ${a.minFreeFiveHourPct}%` : "";
  const note = `${windows.join(" / ")} · резерв недели ${reserve}${fiveHour} · источник ${a.quotaSource ?? "неизвестен"} · данные от ${fmtDate(a.observedAt)}${a.error ? " · чтение не подтверждено" : ""}${dayDelta !== undefined ? ` · за сутки +${r1(dayDelta)} п.п.` : ""}`;
  return `<tr><td style="padding:10px 0 0 0;${txt(15, C.text, 600)}">${esc(a.label)}</td><td align="right" style="padding:10px 0 0 0;${txt(15, color, 700)};white-space:nowrap">${a.blocked ? "не трогаем" : stale ? "неизвестно" : a.skippedUntil ? "ждём сброса" : `${used ?? "?"}%`}</td></tr>
<tr><td colspan="2">${bar(parts, 10).replace("margin:16px 0 10px", "margin:6px 0 4px")}<div style="${txt(12, C.muted)}">${esc(note)}</div></td></tr>`;
}

function dayDeltas(history, accounts, now) {
  const dayAgo = now.getTime() - 24 * 3600 * 1000;
  const old = [...history].reverse().find((h) => Date.parse(h.at) <= dayAgo);
  const out = {};
  for (const a of accounts) {
    if (!a.id) continue;
    const prev = old?.accounts?.find((x) => x.id === a.id);
    if (prev?.weeklyPct === undefined || a.weeklyPct === undefined) continue;
    if (prev.weeklyResetsAt !== a.weeklyResetsAt) continue;
    out[a.id] = Math.max(0, a.weeklyPct - prev.weeklyPct);
  }
  return out;
}

function limitsCard(tasks, state, history, now) {
  if (!state?.accounts) return card(`${title("Лимиты")}<div style="${txt(14, C.muted)};margin-top:10px">Данных о лимитах нет: запусти progress.mjs collect.</div>`);
  const deltas = dayDeltas(history, state.accounts, now);
  const limits = state.accounts.map((a) => limitRow(a, deltas[a.id], now)).join("");
  return card(`<div style="${txt(16, C.text, 700)}">Лимиты подписок</div>
<div style="${txt(12, C.muted)};margin-top:4px">Подписки фиксированные; тёмно-красный хвост — резерв, туда агенты не заходят.</div>
${rows(limits)}`);
}

// Main block: what each task cost, in API-equivalent dollars, and who did it.
function spendCard(tasks, state) {
  if (!state?.perTask) return "";
  const list = Object.entries(state.perTask)
    .map(([id, r]) => ({ r, t: tasks.find((x) => x.id === Number(id)) }))
    .filter((x) => x.t && x.t.status !== "done" && x.r.usd >= 0.01)
    .sort((a, b) => b.r.usd - a.r.usd);
  const onTasks = Object.values(state.perTask).reduce((s, r) => s + (r.usd ?? 0), 0);
  const coord = state.coordination?.usd ?? 0;
  const items = list
    .map(({ r, t }) => {
      const who = Object.entries(r.models ?? {})
        .filter(([, v]) => v >= 0.01)
        .sort((a, b) => b[1] - a[1])
        .map(([m, v]) => `${esc(shortModel(m))} ${usd(v)}`)
        .join(" · ");
      const review = r.usd ? Math.round((r.usdReview / r.usd) * 100) : 0;
      const limit = r.claude + r.codex >= 0.1 ? ` · лимит недели ${r1(r.claude + r.codex)} п.п.` : "";
      return `<tr><td width="30" valign="top" style="padding:8px 0">${logo(t.project, 20)}</td><td style="padding:8px 0;${txt(15, C.soft)}">${link(`task-${t.id}`, `#${t.id} ${esc(t.title)}`, C.text)}<div style="${txt(12, C.muted)};margin-top:2px">${who || "—"}</div><div style="${txt(12, C.muted)}">${STATUS_VIEW[t.status].label.toLowerCase()}${originNote(t)} · сессий ${r.sessions} · ревью ${review}%${limit}</div></td><td align="right" valign="top" style="padding:8px 0;${txt(17, C.text, 700)};white-space:nowrap">${usd(r.usd)}</td></tr>`;
    })
    .join("");
  return card(`${title("Расходы по задачам", usd(onTasks + coord))}
<div style="${txt(13, C.muted)};margin-top:6px">Эквивалент цен API за все токены агентов: сколько стоила бы работа без подписки. На задачи ${usd(onTasks)}, координация ${usd(coord)}.</div>
${rows(items || `<tr><td style="${txt(14, C.muted)};padding-top:8px">Расходов по задачам пока нет.</td></tr>`)}
<div style="${txt(13, C.muted)};margin-top:10px">${link("spend", "Вся таблица и история на сайте →")}</div>`);
}

// Rule-based suggestions for the digest.
export function optimizationPlan({ tasks, state, queue = null, now = new Date() }) {
  const out = [];
  const claude = state?.accounts?.find((a) => a.id === "claude");
  const codex = (state?.accounts ?? []).filter((a) => a.provider === "codex" && !a.blocked);
  const codexReady = codex.some(
    (a) => !a.skippedUntil && quotaWindowFresh(a, "weekly", now) && a.weeklyPct < 100 - (a.minFreeWeeklyPct ?? 10),
  );
  if (quotaWindowFresh(claude, "weekly", now)) {
    const left = (Date.parse(claude.weeklyResetsAt) - now.getTime()) / (24 * 3600 * 1000);
    const pace = Math.round(((7 - Math.max(0, left)) / 7) * 90);
    if (claude.weeklyPct + 10 < pace)
      out.push(`Claude Max недоиспользован: ${claude.weeklyPct}% при графике ${pace}%. Планы, ревью, мелкие и средние задачи запускаем на Claude, параллельно до 6 исполнителей.`);
  }
  if (!codexReady) {
    const next = codex.map((a) => a.skippedUntil ?? a.weeklyResetsAt).filter(Boolean).sort()[0];
    out.push(`Свежий доступный резерв Codex не подтверждён${next ? ` (сброс ${fmtDate(next)})` : ""}; доступность проверит провайдер.`);
  } else out.push("Codex доступен: объёмная реализация, тесты и миграции на Codex, план и ревью на Claude.");
  for (const [id, r] of Object.entries(state?.perTask ?? {})) {
    const total = r.claude + r.codex;
    const t = tasks.find((x) => x.id === Number(id));
    if (queue && !t) continue;
    const issues = [];
    if (t?.estimate && total > t.estimate * 1.5) issues.push(`потрачено ${r1(total)} п.п. при оценке ${t.estimate}`);
    if (total >= 3 && r.review / total > 0.5) issues.push(`${Math.round((r.review / total) * 100)}% ушло на ревью и переделки`);
    if (issues.length)
      out.push(`#${id}${t ? ` ${t.title}` : ""}: ${issues.join(", ")}. Перед следующим кругом уточнить ТЗ и сценарий приёмки (Claude Opus, коротко), а не запускать ещё одно ревью.`);
  }
  return out;
}

function planCard(items, notes) {
  const list = items.map((i) => `<tr><td width="18" valign="top" style="padding:9px 0 0 0;${txt(14, C.amber)}">•</td><td style="padding:5px 0;${txt(14, C.soft)}">${esc(i)}</td></tr>`).join("");
  return card(`${title("План оптимизации")}${rows(list)}${notes ? `${divider}<div style="${txt(14, C.soft)};white-space:pre-line">${esc(notes)}</div>` : ""}`);
}

// deploys: { nexeloq: { railway, neon }, groshly: {...}, notes: [] }
function deploysCard(deploys) {
  if (!deploys) return "";
  const ok = (v) => (/fail|crash|error/i.test(v ?? "") ? C.red : /build|deploy|queued|progress/i.test(v ?? "") ? C.amber : C.green);
  const row = (name, d = {}) =>
    `<tr><td style="padding:8px 0;${txt(15, C.text, 600)}">${name}</td>${["railway", "neon"].map((k) => `<td style="padding:8px 0 8px 8px;${txt(13, ok(d[k]))}"><span style="${txt(11, C.muted)}">${k[0].toUpperCase() + k.slice(1)}</span><br>${esc(d[k] ?? "—")}</td>`).join("")}</tr>`;
  const notes = (deploys.notes ?? []).map((n) => `<div style="${txt(13, C.muted)};margin-top:6px">${esc(n)}</div>`).join("");
  return card(`${title("Деплои")}${rows(row("Nexeloq", deploys.nexeloq) + row("Groshly", deploys.groshly))}${notes}`);
}

export function publicationNote(publication, now) {
  if (!publication) return "";
  const { publishedAt, pending, unpublished, checkoutError } = publication;
  const hours = Math.max(0, Math.floor((now - new Date(publishedAt)) / 3_600_000));
  const email = unpublished !== undefined; // the site page (progress-local) keeps the plain wording
  const latest = !email ? (publishedAt ? `Снимок на сайте от ${fmtDate(publishedAt)} · возраст ${hours} ч.` : "Дата последнего опубликованного снимка неизвестна.")
    : !publishedAt ? "Публикации сайта нет: цифры письма из локальных данных main и могут отличаться от сайта."
    : unpublished ? `Файл опубликованного снимка от ${fmtDate(publishedAt)} не найден: цифры письма из локальных данных main.`
    : `Цифры письма совпадают с сайтом: снимок от ${fmtDate(publishedAt)} · возраст ${hours} ч.`;
  const reasons = {
    pending: "Ожидает публикации",
    "deploy-failed": "Ошибка публикации на progress.nexeloq.com",
  };
  const checkout = checkoutError ? ` Код публикации не обновлён: ${checkoutError.reason} (${fmtDate(checkoutError.at)}).` : "";
  return `${latest}${pending ? ` ${reasons[pending.reason]}. Локальный снимок от ${fmtDate(pending.at)} ожидает публикации.` : ""}${checkout}`;
}

export function renderOwnerDigest({ tasks, queue = null, state = null, history = [], deploys = null, notes = "", now = new Date(), logos = LOGOS, publication, mainCommit, snapshotAt }) {
  logoSrc = logos;
  const current = [1, 2, 3].find((s) => tasks.some((t) => t.stage === s && t.status !== "done")) ?? 3;
  const c = countBy(tasks);
  const claude = state?.accounts?.find((a) => a.id === "claude");
  const stamp = new Date(snapshotAt ?? now).toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  const subject = `Прогресс: готово ${queue?.completedCount ?? c.done}/${tasks.length + (queue?.completedCount ?? 0)}, в работе ${c.in_progress}, ждёт приёмки ${c.accepting}${claude?.weeklyPct !== undefined ? ` · Claude ${claude.weeklyPct}%` : ""}`;
  const plan = optimizationPlan({ tasks, state, queue, now });
  // Gmail strips interactive CSS, so the tabs open the same view on the history site.
  const pill = (hash, inner) => `<td style="padding:0 6px 6px 0"><a href="${SITE_URL}#${hash}" style="display:inline-block;padding:7px 12px;border:1px solid ${C.border};border-radius:999px;${txt(13, C.soft)};text-decoration:none;white-space:nowrap">${inner}</a></td>`;
  const tabs = `<table cellspacing="0" cellpadding="0"><tr>${pill("overview", "Обзор")}${pill("tasks", "Задачи")}${pill("spend", "Расходы")}${pill("history", "История")}</tr></table>`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"></head>
<body style="margin:0;padding:0;background:${C.page}" bgcolor="${C.page}">
<table width="100%" cellspacing="0" cellpadding="0" bgcolor="${C.page}" style="background:${C.page}"><tr><td align="center" style="padding:20px 12px;font-family:${FONT};line-height:1.35">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%">
<tr><td style="padding:0 4px 12px 4px"><div style="${txt(24, C.text, 700)}">${logo("nexeloq", 30)}${logo("groshly", 30)}</div><div style="${txt(13, C.muted)};margin-top:4px">Снимок от ${esc(stamp)}${mainCommit ? ` · main ${esc(mainCommit.slice(0, 7))}` : ""}</div>${publication ? `<div style="${txt(13, C.muted)};margin-top:4px">${esc(publicationNote(publication, now))}</div>` : ""}</td></tr>
<tr><td style="padding:0 0 16px 0">${tabs}</td></tr>
${queue && !queue.available ? card(`${title("Нет данных очереди")}`) : ""}
${queue ? "" : card(`${title("Путь")}<div style="height:12px"></div>${stagePath(tasks, current)}`)}
${stateCard(tasks, queue)}
${spendCard(tasks, state)}
${allTasksCard(tasks, state?.perTask, queue)}
${planCard(plan, notes)}
${deploysCard(deploys)}
${limitsCard(tasks, state, history, now)}
<tr><td style="padding:4px 4px 0 4px;${txt(12, C.muted)}">Письмо собрано из ${queue ? "снимка очереди" : "tasks/*.md"} и локальных логов агентов (tools/agents/progress.mjs). Статус «готово» ставится только после приёмки владельцем.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, html, plan };
}
