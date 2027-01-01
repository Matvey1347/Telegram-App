#!/usr/bin/env node
// Development-only dispatcher, no model calls. Keeps four independent lanes
// full so progress does not depend on one coordinator thread: verify (tasks on
// prod waiting for an agent check), finish (in_progress with no live thread),
// build (queued with all dependencies met) and a reserved Groshly lane.
// One task never gets two threads or PRs: a task with an open PR or a live
// thread is only continued by a single finish run. A launch counts only when
// delegate.mjs reports a started thread; repeated attempts and failed starts
// back off exponentially. State is saved after every launch.
// Usage: dispatch.mjs [--once|--watch] [--dry-run]
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, loadavg } from "node:os";
import { BUDGET, STOP_MESSAGE, runStart, staleThreads } from "./thread-budget.mjs";
import { coordinatorContext, withoutCaller } from "./coordinator-context.mjs";
import { requestHandoffs } from "./coordinator-handoff.mjs";
import { overBudget } from "./token-budget.mjs";
import { collect, readConfig } from "./usage-collect.mjs";
import { weeklyPace } from "./limits-policy.mjs";
import { keepQuotaGuard } from "./quota-guard.mjs";
import { join } from "node:path";
import { cleanupNote, finishedThreads } from "./thread-cleanup.mjs";
import { TITLE_ID, heldBySharedPr, prTaskId, withNamedTask } from "./issue-queue.mjs";
import { writeQueueSnapshot } from "./progress-queue.mjs";
import { oneLine } from "./one-line.mjs";

export { prTaskId };

const PROJECT = "f4c3cccd-2e33-4f32-9d94-b3a3b71bc7d1";
const STATE_DIR = join(homedir(), ".config", "nexeloq-agents");
const STATE = join(STATE_DIR, "dispatch-state.json");
const STAGE1_RESERVE_MAX = 12; // fewer ready stage-1 builds than this: stages 2+ may use the free slots
// total, maxLoad and minFreeMemPct keep the owner's 24 GB Mac from restarting (2026-12-29).
export const LIMITS = { total: 20, verify: 8, finish: 8, groshlyMin: 2, cooldownMs: 60 * 60_000, maxLoad: 16, maxAttempts: 3, exhaustedRetryMs: 12 * 3600_000, minFreeMemPct: 20 };
// delegate.mjs owns model routing: standard starts on Terra even when this
// dispatcher requests a preferred provider; other tiers may honor preference.
// Cost policy (owner 2026-12-15): "critical" only from the title (the body
// mentions these words in a third of all tasks) and trivial tasks go to the
// cheapest tier. Sol is never chosen here; the router keeps it as last resort.
export const isCritical = (task) => /публикац|расписан|финанс|миграц|деньг/i.test(task.title ?? "");
export const criticalArgs = (task) => isCritical(task) ? ["--critical"] : [];
// Owner 2026-12-15 (ENGINEERING_RULES.md#acceptance-local-first): prod acceptance
// only for these classes; everything else closes after local acceptance and a smoke check.
export const needsProdAcceptance = (task) =>
  /публикац|расписан|claim|клейм|транспорт|телеграм|telegram|(?:^|[^а-я])бот|mtproto|webhook|вебхук|миграц|бэкфил|backfill|деньг|валют|сделк|платеж|платёж|баланс|долг|деплой|deploy|railway|инфраструктур|cron|переменн|реклам|planning|schedul|payment|billing|invoice|интеграци|не воспроизвод/i.test(`${task.title ?? ""} ${task.body ?? ""}`);
// Build retries use a stronger tier; verify stays standard, including retries.
export const tierFor = (lane, task, critical = isCritical(task), attempts = 0) =>
  lane === "verify" ? "standard" : critical ? "critical" : attempts >= 1 ? "complex" : Number(task.estimate) <= 1 ? "quick" : "standard";

// The router ignores this preference for standard, including verify retries.
// Owner 2026-12-22: the Claude weekly limit is doubled and resets by 25.12, so use it up first.
export const CLAUDE_BURN_UNTIL = Date.parse("2026-12-25T00:00:00Z");
export const preferFor = (index, critical, attempts = 0, now = Date.now(), pace = null) =>
  ((!critical && pace && pace.usedPct < pace.allowedPct - pace.slackPct) || now < CLAUDE_BURN_UNTIL || attempts >= 2 || (attempts === 0 && !critical && index % 4 === 0) ? ["--prefer", "claude"] : []);
const LIVE = ["running", "starting", "waiting", "limited"];
const PREVIEW_LOGIN = "Для входа в собственный preview-браузер используй `node tools/agents/nexeloq-test-login.mjs --preview-file` и docs/agents/NEXELOQ_TEST_LOGIN.md; для Groshly — `node tools/agents/groshly-test-login.mjs --preview-bridge` и docs/agents/GROSHLY_TEST_LOGIN.md. Отдельная Playwright-сессия не переносится в preview.";
const PREFACE = {
  build: "Реализуй задачу целиком: план из 3-5 шагов, маленькие шаги, регрессионный тест, один PR до ~300 строк.",
  finish: "Задача уже начата (ищи ветку r<номер>-*, открытый PR и записи в tasks/). Не начинай заново и не открывай второй PR: найди, что сделано, доведи открытый PR до зелёного CI и мержа. Если открытых PR по задаче несколько, оставь один с наибольшим прогрессом, остальные закрой со ссылкой на него. Если открытых PR нет, но критерии приёмки не закрыты (в tasks/ и ROADMAP остались срезы), НЕ завершайся с отчётом «остались срезы»: возьми следующий непокрытый срез (ветка от свежего main, TDD, один PR до ~300 строк), доведи до зелёного CI и слияния; повторяй срез за срезом, пока критерии не выполнены, и тогда ставь status: accepting (дымовую проверку после деплоя делает проверяющий и закрывает как done; прод-приёмка по сценарию только для классов из ENGINEERING_RULES.md#acceptance-local-first). Заканчивать без PR можно только если нужен ответ владельца, и тогда назови вопрос одной строкой.",
  verify: `Ты только проверяющий: код не правь. ${PREVIEW_LOGIN} Проверь задачу на проде по сценарию приёмки, свои тестовые данные удали и убедись, что их нет, поставь status: done (или верни в in_progress с описанием бага).`,
};
// Owner 2026-12-29: review must not stall. A step that production cannot show is
// covered locally instead of staying open (ENGINEERING_RULES.md#acceptance-local-first).
const UNREPRODUCIBLE = "Задача не должна висеть из-за шага, который на проде не воспроизвести. Сначала попробуй создать нужные данные сам в Test (маркер ZZ, потом удалить). Если шаг всё равно невозможен (нужно искусственно вызвать сбой или таймаут, нет Telegram-клиента или устройства, нужно больше тестовых каналов, чем есть, нет нужных внешних данных), проверь этот шаг на коде задеплоенного SHA локально: тестом поведения этой задачи или на локальном стенде, если стенд реально выполняет этот шаг (отправка в Telegram и воркеры публикации там выключены; если покрыть нечем, это не проверено: статус не меняй). Всё, что на проде воспроизвести можно, проверь на проде. Если всё прошло, закрой задачу и перечисли в комментарии, какие шаги проверены только локально и чем. Найденный баг или упавший тест никогда не закрывают задачу.";
const COMMON = `Ты исполнитель. Тяжёлые проверки (tsc, jest, vitest, сборки) запускай только через \`~/.config/nexeloq-agents/heavy.sh <команда>\`, тесты — не больше 2 воркеров (\`--maxWorkers=2\`): Mac общий. Работай по AGENTS.md и docs/agents/MULTI_AGENT.md, начни с \`node tools/agents/graph.mjs seed\` и запросов к графу. Владелец НЕ мержит и НЕ проверяет: после зелёного CI и ревью другим провайдером (при недоступности Codex Claude проверяет свои изменения) ты сам вливаешь PR (прямо перед мержем запусти \`node tools/agents/merge-window.mjs\`: вливай только при коде 0; при 1 жди названного времени и проверь снова; при 2 проверка не удалась: не вливай, повтори, а если не проходит, напиши причину в отчёте; правило и исключение: ENGINEERING_RULES.md, Development workflow), сам проверяешь по сценарию, чистишь тестовые данные, ставишь status только в своём файле tasks/ (docs/ROADMAP.md не трогай). Проверки на проде Nexeloq делай ТОЛЬКО в workspace Test под пользователем Test Agent из .env.users (читай значения внутри процесса, не печатай, не передавай в argv; вошедший браузер: \`node tools/agents/nexeloq-test-login.mjs\`, docs/agents/NEXELOQ_TEST_LOGIN.md); в рабочий workspace Business никаких тестовых записей. В Test подключены каналы «Test Hi Bot» и «Test 2», MTProto @tgManage770 и группа уведомлений «Test Nexeloq Group». Groshly: только тестовый админ из .env.users, никогда личный Groshly владельца. Все созданные данные помечай маркером ZZ-<задача>-<дата>, записывай ID, сразу после проверки удаляй через приложение и убеждайся, что их нет. Если создал что-то в Business, сразу удали и сообщи ID. Секреты не печатать. Отчёт одной строкой. Только затронутые тесты, jest с --maxWorkers=2. Автономный режим: скилл tdd требует согласовать швы тестирования с пользователем, здесь пользователя нет — запиши швы в план сам, считай их подтверждёнными и сразу пиши тест; никогда не останавливайся с вопросом и не жди ответа. Статус после мержа: всегда accepting, никогда сразу done: done ставит проверяющий после дымовой проверки прода (обычные задачи) или после полной прод-приёмки (классы из ENGINEERING_RULES.md#acceptance-local-first: публикация и планирование, Telegram-интеграции, миграции с данными, деньги, деплой и инфраструктура, а также задачи, чей сценарий локально не воспроизводится).`;

// Wait after the n-th attempt: cooldown, then doubled per further attempt.
export const backoffMs = (n, limits = LIMITS) => (n <= 0 ? 0 : limits.cooldownMs * 2 ** (n - 1));

export function plan({ tasks, threads, prs = [], state = {}, now = Date.now(), load = 0, freeMemPct = 100, limits = LIMITS }) {
  if (load > limits.maxLoad) return { launch: [], reason: "load" };
  if (freeMemPct < limits.minFreeMemPct) return { launch: [], reason: "memory" };
  const live = threads.filter((t) => LIVE.includes(t.status) && !t.settled);
  const liveIds = new Set(live.map((t) => TITLE_ID.exec(t.title)?.[1]).filter(Boolean).map(Number));
  // A draft never holds an accepting task: its code is merged, so the draft is other work under its number.
  const accepting = new Set(tasks.filter((t) => t.status === "accepting").map((t) => t.id));
  const prIds = new Set(prs.filter((pr) => !(pr.draft && accepting.has(prTaskId(pr)))).map(prTaskId).filter(Boolean));
  const last = (id) => Math.max(...["build", "finish", "verify"].map((l) => state[`${l}:${id}`] ?? 0));
  const tries = (id) => Math.max(last(id) ? 1 : 0, ["build", "finish", "verify"].reduce((n, l) => n + (state[`n:${l}:${id}`] ?? 0), 0));
  // A task out of attempts rests for exhaustedRetryMs and then gets a fresh try, so one bad
  // stretch (broken executor, blocked preflight) cannot freeze it forever.
  const resting = (at, n) => now - at < backoffMs(n, limits) || (n >= limits.maxAttempts && now - at < limits.exhaustedRetryMs);
  const cool = (id) => resting(last(id), tries(id));
  // A launch that did not start uses up no attempt but waits the same way (at
  // most exhaustedRetryMs), or it would repeat on every pass (9981).
  const failing = (lane, id) => now - (state[`fail:${lane}:${id}`] ?? -Infinity) <
    Math.min(backoffMs(state[`nf:${lane}:${id}`] ?? 1, limits), limits.exhaustedRetryMs);
  // Verification counts only its own attempts: build and finish runs must not park a
  // task that has just reached accepting.
  const verifyFree = (t) => !liveIds.has(t.id) && !failing("verify", t.id) &&
    !resting(state[`verify:${t.id}`] ?? 0, state[`n:verify:${t.id}`] ?? (state[`verify:${t.id}`] ? 1 : 0));
  const okIds = new Set(tasks.filter((t) => t.status === "done" || t.status === "accepting").map((t) => t.id));
  // A live thread, a manual chat or a recent attempt on one task of a shared PR counts for all.
  const held = heldBySharedPr(tasks, prs, (t) => liveIds.has(t.id) || (t.status !== "done" && t.labels?.includes("manual")) ||
    cool(t.id) || failing("build", t.id) || failing("finish", t.id));
  const free = (lane, t) => !held.has(t.id) && !liveIds.has(t.id) && !cool(t.id) && !failing(lane, t.id);
  const open = (t) => prIds.has(t.id) && ["queued", "in_progress", "accepting"].includes(t.status);
  const lanes = {
    verify: tasks.filter((t) => t.status === "accepting" && !t.waitDeploy && !prIds.has(t.id) && verifyFree(t)),
    finish: tasks.filter((t) => (t.status === "in_progress" || open(t)) && free("finish", t)),
    build: tasks.filter((t) => t.status === "queued" && !prIds.has(t.id) && (t.depends ?? []).every((d) => okIds.has(d)) && free("build", t)),
  };
  // Stage order: "fix what is broken" (1) first; later stages only start when no stage-1 task is ready.
  for (const lane of ["finish", "build"]) lanes[lane].sort((a, b) => (a.stage ?? 9) - (b.stage ?? 9) || (a.order ?? 0) - (b.order ?? 0));
  const stage1Ready = lanes.build.some((x) => x.stage === 1) || lanes.finish.some((x) => x.stage === 1);
  // Stage 1 goes first, but later stages fill the slots stage 1 cannot use (owner 2026-12-21: take more tasks).
  if (stage1Ready) { lanes.build = lanes.build.filter((x) => x.stage === 1 || x.project === "groshly" || lanes.build.filter((y) => y.stage === 1).length < STAGE1_RESERVE_MAX); }
  const used = live.length - live.filter((t) => /Координатор/.test(t.title)).length;
  let room = limits.total - used;
  const out = [];
  const take = (lane, n, filter = () => true) => {
    for (const t of lanes[lane].filter(filter)) {
      if (n <= 0 || room <= 0) break;
      if (out.some((o) => o.task.id === t.id)) continue;
      out.push({ lane, task: t }); n--; room--;
    }
  };
  const liveGro = live.filter((t) => tasks.find((x) => x.id === Number(/^(?:R|V)(\d+)/.exec(t.title)?.[1]))?.project === "groshly").length;
  const g = (t) => t.project === "groshly";
  for (const lane of ["finish", "build", "verify"]) take(lane, Math.max(0, limits.groshlyMin - liveGro - out.filter((o) => g(o.task)).length), g);
  take("verify", limits.verify - live.filter((t) => /^V\d+/.test(t.title)).length);
  take("finish", limits.finish - live.filter((t) => /^R\d+/.test(t.title) && tasks.find((x) => x.id === Number(/^R(\d+)/.exec(t.title)[1]))?.status === "in_progress").length);
  take("build", room);
  take("finish", room);
  return { launch: out, reason: "ok", live: used };
}

const SMOKE_PREFACE = `Ты только проверяющий: код не правь. ${PREVIEW_LOGIN} Задача не из классов обязательной прод-приёмки и уже принята локально. Сделай только дымовую проверку: версия деплоя из health (api.nexeloq.com/api/health, www.nexeloq.com/health, groshly.nexeloq.com/health) содержит коммит PR (git merge-base --is-ancestor <коммит PR> <SHA деплоя>) и приложение открывается. Данные на проде не создавай; общие инструкции выше про тестовые данные и preflight на прод к этой задаче не относятся. Если проверка прошла, поставь status: done; если нет, верни в in_progress с описанием.`;

const RETRY_PREFACE = "ПОВТОРНЫЙ ЗАПУСК: прошлая попытка остановилась без PR или результата. «Невозможно» и «нужен ответ» здесь почти всегда неверно. Задача переписана: сначала git status/log и открытые PR по задаче, потом одним непрерывным ходом доведи до PR и зелёного CI; блокер обходи (локальная приёмка и тестовый пользователь НЕ блокеры PR, приёмку сделает верификатор). Не пиши план вместо работы.";
// A task from a GitHub Issue keeps its status there, not in tasks/.
const issueNote = (lane, task) => `

ИСТОЧНИК: Issue ${task.issueRef} (docs/agents/ISSUES_WORKFLOW.md). Это отменяет всё, что выше сказано про status в tasks/: файл задачи не создавай и не меняй.${task.area ? ` Сначала прочитай правила области: docs/agents/areas/${task.area}.md.` : ""} Ветка r${task.id}-…, PR «R${task.id} · …», в описании PR пиши «Refs ${task.issueRef}», не «Closes». Если в ветке или PR не номер ${task.id}, или один PR закрывает несколько Issues, свяжи его с каждым: «node tools/agents/issues.mjs link ${task.issue} <PR>». ${lane === "verify"
    ? `Проверка прошла: \`node tools/agents/issues.mjs close ${task.issue}\`. Не прошла (найден баг): опиши его \`node tools/agents/issues.mjs comment ${task.issue} "…"\` и выполни \`node tools/agents/issues.mjs status ${task.issue} in-progress\`. ${lane === "verify" && needsProdAcceptance(task) ? "Шаг, невозможный на проде, закрывай по правилу о локальной проверке выше. " : ""}Не смог проверить ничего (не открылся вход или прод) — это не баг: статус не меняй, напиши причину той же командой comment.`
    : `Когда все PR влиты: \`node tools/agents/issues.mjs status ${task.issue} merged\`; localhost и прод дальше отметит скрипт. Нужен ответ владельца: задай один вопрос комментарием в Issue и поставь status needs-owner.`}
`;
export function brief(lane, task, sha, attempts = 0) {
  return baseBrief(lane, task, sha, attempts) + (task.issue ? issueNote(lane, task) : "");
}
function baseBrief(lane, task, sha, attempts) {
  if (attempts >= 1 && lane !== "verify") return `${RETRY_PREFACE}\n\n${baseBrief(lane, task, sha, 0)}`;
  if (lane === "verify" && !needsProdAcceptance(task)) return `${COMMON}\n\nРежим: verify. ${SMOKE_PREFACE}\n\nЗАДАЧА:\n${task.raw ?? `#${task.id} ${task.title}\n${task.body ?? ""}`}\n`;
  return `${COMMON}\n\nРежим: ${lane}. ${PREFACE[lane]}${lane === "verify" ? ` HEAD main: ${sha} (это не версия деплоя). Версию на проде бери из health (api.nexeloq.com/api/health, www.nexeloq.com/health, groshly.nexeloq.com/health): приёмка допустима, если SHA деплоя содержит коммит с кодом этой задачи (git merge-base --is-ancestor <коммит PR> <SHA деплоя>); коммиты после него только с docs/tasks деплоя не требуют. Для production:acceptance-preflight строки каналов уже выгружены координатором (SELECT-only, без чатов и токенов) в ~/.config/nexeloq-agents/preflight-channels.json: передай этот файл в --channels, доступ к БД не нужен и не запрашивай. Сейчас там два приватных тестовых канала workspace Test («Test Hi Bot» и «Test 2», оба без публичного username): --required-channels 2 допустим. Задачи Groshly без каналов: --required-channels 1 тоже допустим, проверяй версию деплоя; Groshly-проверки только тестовым админом из .env.users, в личном Groshly владельца ничего не создавай. ${UNREPRODUCIBLE}` : ""}\n\nЗАДАЧА:\n${task.raw ?? `#${task.id} ${task.title}\n${task.body ?? ""}`}\n`;
}

function sh(cmd, args, opts = {}) {
  const env = { ...withoutCaller(process.env), PATH: `${homedir()}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH ?? ""}` };
  return execFileSync(cmd === "node" ? process.execPath : cmd, args, { env, encoding: "utf8", maxBuffer: 64 << 20, ...opts });
}

// What delegate.mjs prints to stderr before the real failure, if there is one.
// Whole known lines only: an error that merely mentions such a phrase stays.
const NOTICE = new RegExp([/^over budget #\d+ /, /^tasks not read \(.*\); budget flags skipped$/, /^tasks: skipped \S+\.md: /,
  /^tasks: \S+ not found, using /, /^Quota collection failed; using last saved/, /^starting on \S+ \S+ \(/, /^ {2}\S+ not used: /,
  /^ {2}\S+: weekly quota unknown; provider will check availability$/, /^ {2}Claude: недельный темп /, /^ {2}.+, trying the next model$/].map((r) => r.source).join("|"));

// The provider's error is in the JSON on stdout; other failures are the error
// line, or else the last line, of stderr once the notices are dropped.
function failureReason(e) {
  try {
    const { error } = JSON.parse(/\{[\s\S]*\}/.exec(e.stdout ?? "")[0]);
    if (error) return oneLine(error.message ?? error);
  } catch {}
  const lines = String(e.stderr ?? "").split("\n").filter((l) => l.trim() && !NOTICE.test(l));
  const line = lines.find((l) => /^\w*Error\b/.test(l)) ?? lines.at(-1);
  if (line) return oneLine(line);
  if (e.status == null) return oneLine(e.message);
  // Only notices were printed: the last one may still explain the exit.
  const last = String(e.stderr ?? "").split("\n").filter((l) => l.trim() && !/^over budget #/.test(l) && !/^ {2}Claude: недельный темп /.test(l)).at(-1);
  return oneLine(`delegate exit code ${e.status}${last ? `: ${last}` : ", no error text"}`);
}

// delegate.mjs prints the started thread as JSON on stdout and exits 75 when
// every provider is out of usage; anything else did not start a thread.
export function launchOutcome(run) {
  try {
    const out = run();
    const json = /\{[\s\S]*\}/.exec(out ?? "")?.[0];
    const parsed = json ? JSON.parse(json) : {};
    return parsed.threadId && !parsed.error ? { started: true, threadId: parsed.threadId } : { started: false, reason: "no-thread" };
  } catch (e) {
    if (e.status === 75) return { started: false, reason: "limits" };
    if (e.status === 76) return { started: false, reason: "pace" };
    return { started: false, reason: failureReason(e) };
  }
}

// Written aside and renamed: a pass killed mid-write must not lose the file.
export function saveState(file, state) {
  writeFileSync(`${file}.tmp`, JSON.stringify(state));
  renameSync(`${file}.tmp`, file);
}

// Starts the planned launches one by one and saves the state after each, so a
// restart in the middle of a pass keeps every attempt and pause.
export function launchAll({ launch, state, start, save, now = Date.now, warn = console.error }) {
  const planned = [];
  const started = [];
  for (const [index, { lane, task }] of launch.entries()) {
    const entry = `${lane}:${task.id}`;
    planned.push(entry);
    let outcome;
    try { outcome = start({ lane, task, index, attempts: state[`n:${entry}`] ?? 0 }); } catch (e) { outcome = { started: false, reason: oneLine(e.message) }; }
    if (!outcome.started) warn(`${new Date(now()).toISOString()} launch ${entry} not started: ${outcome.reason}`);
    if (outcome.reason === "limits") return { planned, started, reason: "limits" };
    if (outcome.reason === "pace") continue;
    if (outcome.started) {
      state[entry] = now();
      state[`n:${entry}`] = (state[`n:${entry}`] ?? 0) + 1;
      delete state[`fail:${entry}`];
      delete state[`nf:${entry}`];
      started.push(entry);
    } else {
      state[`fail:${entry}`] = now();
      state[`nf:${entry}`] = (state[`nf:${entry}`] ?? 0) + 1;
    }
    save(state);
  }
  return { planned, started, reason: "ok" };
}

// Spend from every transcript, read once per pass and handed to each launch;
// budget warnings about other tasks are printed here, once. Without it a
// launch reads everything itself, as a manual one does.
function passUsage(tasks) {
  try {
    const usage = collect({ tasks });
    const file = join(STATE_DIR, "dispatch-usage.json");
    writeFileSync(file, JSON.stringify(usage), { mode: 0o600 });
    for (const flag of overBudget(tasks, usage.perTask)) console.error(`over budget #${flag.id} ${flag.title}: ${flag.reason}`);
    return { args: ["--usage-base", file], usage };
  } catch (e) {
    console.error(`usage not read for the pass: ${oneLine(e.message)}`);
    return { args: [], usage: null };
  }
}

// Open PRs through the GitHub API with the git credential helper's token,
// read inside this process and never printed.
function github() {
  const cred = sh("git", ["credential", "fill"], { input: "protocol=https\nhost=github.com\n\n" });
  const token = /^password=(.*)$/m.exec(cred)?.[1];
  const repo = /github\.com[/:]([^/]+\/[^/.]+)/.exec(sh("git", ["remote", "get-url", "origin"]))?.[1];
  if (!token || !repo) throw new Error("no GitHub credential or remote");
  return async (path) => {
    const r = await fetch(`https://api.github.com/repos/${repo}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" } });
    if (!r.ok) throw new Error(`GitHub ${r.status}`);
    return r.json();
  };
}

async function openPullRequests(get) {
  const all = [];
  for (let page = 1; page <= 5; page++) {
    const body = await get(`/pulls?state=open&per_page=100&page=${page}`);
    all.push(...body.map((p) => ({ number: p.number, head: p.head.ref, title: p.title, draft: p.draft })));
    if (body.length < 100) break;
  }
  return all;
}

// Stops dispatcher threads over their time budget (thread-budget.mjs). Only
// threads past maxAge cost GitHub calls; a stop is a message the agent gets as
// its next turn, and it counts as an attempt for the task's backoff.
async function enforceBudget(get, raw, state, dryRun) {
  const executors = raw.filter((t) => !t.settledAt && LIVE.includes(t.status) && /^(?:R|V)\d+\b/.test(t.title));
  const startedAt = new Map(executors.map((t) => [t.threadId, runStart(t, state)]));
  const old = executors.filter((t) => Date.now() - startedAt.get(t.threadId) > BUDGET.maxAgeMs && !state[`stop:${t.threadId}`]);
  const repo = (await get("")).full_name.toLowerCase();
  const own = (t) => (t.pullRequests ?? []).filter((p) => String(p.repository ?? "").toLowerCase() === repo).map((p) => p.number);
  const prs = new Map();
  for (const n of new Set(old.flatMap(own))) {
    try {
      const pr = await get(`/pulls/${n}`);
      let ciPending = false;
      if (pr.state === "open") {
        // Pending until every workflow run of the head has completed; no run yet also counts as pending.
        const runs = (await get(`/actions/runs?head_sha=${pr.head.sha}&per_page=100`)).workflow_runs ?? [];
        const checks = (await get(`/commits/${pr.head.sha}/check-runs?per_page=100`)).check_runs ?? [];
        ciPending = runs.length === 0 || runs.some((r) => r.status !== "completed") || checks.some((c) => c.status !== "completed");
      }
      prs.set(n, { updatedAt: pr.updated_at, mergedAt: pr.merged_at, ciPending });
    } catch (e) { prs.set(n, { ciPending: true }); console.error(`budget: PR ${n} unreadable, thread kept (${String(e.message).slice(0, 60)})`); }
  }
  const stale = staleThreads({ threads: old.map((t) => ({ id: t.threadId, title: t.title, status: t.status, createdAt: t.createdAt, startedAt: startedAt.get(t.threadId), prs: own(t) })), prs });
  for (const t of stale) {
    if (dryRun) continue;
    try { sh("t3", ["thread", "send", t.id, STOP_MESSAGE(t.idleMin)]); state[`stop:${t.id}`] = Date.now(); } catch (e) { console.error(`stop ${t.id} failed: ${String(e.message).slice(0, 120)}`); }
  }
  return stale.map((t) => `${t.title.slice(0, 8).trim()} ${t.idleMin}m`);
}

// Real memory pressure, not swap: macOS keeps stale swap pages after a peak and
// never returns them, so swap size says nothing about current headroom.
function freeMemPct() {
  try { return Number(/free percentage: (\d+)%/.exec(sh("memory_pressure", []))?.[1] ?? 100); } catch { return 100; }
}

// One tick at a time across processes (the LaunchAgent loop and manual runs).
// A lock is stale only when its owner process is gone, never by age, and a
// tick removes the lock only while it still holds its own token.
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
export function withLock(file, fn, { isAlive = alive } = {}) {
  try { const pid = Number(readFileSync(file, "utf8").split(":")[0]); if (!pid || !isAlive(pid)) rmSync(file, { force: true }); } catch {}
  const token = `${process.pid}:${Date.now()}:${Math.random()}`;
  try { writeFileSync(file, token, { flag: "wx" }); } catch { return { locked: true }; }
  return Promise.resolve().then(fn).finally(() => { try { if (readFileSync(file, "utf8") === token) rmSync(file, { force: true }); } catch {} });
}

export async function tick(opts = {}) {
  mkdirSync(STATE_DIR, { recursive: true });
  const res = await withLock(join(STATE_DIR, "dispatch.lock"), () => tickUnlocked(opts));
  if (res?.locked) console.log(JSON.stringify({ at: new Date().toISOString(), reason: "locked", launched: [] }));
}

// Queued Issues with a live executor from an earlier pass whose label was not written.
export function startedIssues({ tasks, threads }) {
  const live = new Set(threads.filter((t) => LIVE.includes(t.status) && !t.settled).map((t) => Number(TITLE_ID.exec(t.title)?.[1])));
  return tasks.filter((t) => t.issue && t.status === "queued" && live.has(t.id)).map((t) => t.issue);
}

// state["issues:started"]: Issues whose executor has started and whose label is not
// written yet. Until it is, no lane starts another executor for them.
export const rememberStarted = (state, issue) => { state["issues:started"] = [...new Set([...(state["issues:started"] ?? []), issue])]; };
export const withStarted = (tasks, state) => tasks.map((t) => (t.status === "queued" && state["issues:started"]?.includes(t.issue) ? { ...t, status: "blocked" } : t));

// Marks started Issues and, every 10 minutes, runs the deploy, cost and report sync.
// A GitHub error here only delays a label or the report, never a launch.
const SYNC_EVERY_MS = 10 * 60_000;
async function afterPass({ queue, issuesApi, numbers, state }) {
  try {
    for (const n of numbers) rememberStarted(state, n);
    if (state["issues:started"]?.length) {
      saveState(STATE, state);
      state["issues:started"] = await queue.markStarted(issuesApi, state["issues:started"]);
      saveState(STATE, state);
    }
    if (Date.now() - (state["issues:sync"] ?? 0) < SYNC_EVERY_MS) return;
    await queue.sync(issuesApi);
    state["issues:sync"] = Date.now();
    saveState(STATE, state);
  } catch (e) { console.error(`issues: ${oneLine(e.message)}`); }
}

async function tickUnlocked({ dryRun = false } = {}) {
  const { loadMainTasks } = await import("./progress.mjs");
  let tasks = loadMainTasks();
  // config.json "issueQueue": GitHub Issues decide what is worked on (ISSUES_WORKFLOW.md).
  const queue = readConfig().issueQueue ? await import("./issues.mjs") : null;
  let issuesApi;
  let queueError = null;
  let queueReadAt = null;
  if (queue) {
    try { issuesApi = queue.client({ dryRun }); tasks = await queue.loadQueue(issuesApi, tasks); queueReadAt = new Date(); } catch (e) { queueError = oneLine(e.message); }
  }
  const raw = JSON.parse(sh("t3", ["thread", "list", "--project", PROJECT, "--json"]));
  const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {};
  // A stopped thread stays live until it settles, so its task is not relaunched meanwhile.
  let stopped = [];
  try { stopped = await enforceBudget(github(), raw, state, dryRun); } catch (e) { console.error(`budget: ${String(e.message).slice(0, 120)}`); }
  if (!dryRun) saveState(STATE, state);
  // A coordinator thread over the context limit is told to move to a new thread (#9874).
  const handoffs = requestHandoffs({ threads: raw, state, dryRun, save: (s) => saveState(STATE, s),
    overLimit: () => coordinatorContext({ projectsDir: join(homedir(), ".claude", "projects") }).over,
    send: (id, text) => sh("t3", ["thread", "send", id, text]) });
  const threads = raw
    .map((t) => ({ title: t.title, status: t.status, settled: Boolean(t.settledAt) }));
  // Budgets and handoffs above still ran; without the queue nothing is launched.
  if (queueError) {
    console.log(JSON.stringify({ at: new Date().toISOString(), reason: "issues", error: queueError, stopped, handoffs, launched: [] }));
    return;
  }
  let prs;
  try { prs = withNamedTask(await openPullRequests(github()), tasks); } catch (e) {
    console.log(JSON.stringify({ at: new Date().toISOString(), reason: "github", error: String(e.message).slice(0, 120), launched: [] }));
    return;
  }
  if (queue && !dryRun) {
    const activeIssues = new Set(startedIssues({ tasks, threads }));
    const visibleTasks = withStarted(tasks, state).map((task) => activeIssues.has(task.issue) ? { ...task, status: "in_progress" } : task);
    try { writeQueueSnapshot({ dir: process.env.NEXELOQ_AGENT_STATE ?? STATE_DIR, tasks: visibleTasks, prs, now: queueReadAt }); }
    catch { console.error("progress queue snapshot could not be saved"); }
  }
  const verdict = plan({ tasks: withStarted(tasks, state), threads, prs, state, load: loadavg()[0], freeMemPct: freeMemPct() });
  const sha = sh("git", ["rev-parse", "--short", "origin/main"]).trim();
  const pass = !dryRun && verdict.launch.length ? passUsage(tasks) : { args: [], usage: null };
  const pace = weeklyPace(readConfig().accounts?.claude?.pace, pass.usage?.accounts?.find(a => a.id === "claude"));
  const briefs = join(STATE_DIR, "briefs");
  const start = ({ lane, task, index, attempts }) => {
    mkdirSync(briefs, { recursive: true });
    const file = join(briefs, `${lane}-${task.id}.md`);
    writeFileSync(file, brief(lane, task, sha, attempts) + cleanupNote(finishedThreads(raw, task.id)));
    const critical = isCritical(task);
    const args = ["tools/agents/delegate.mjs", "run", "--tier", tierFor(lane, task, critical, attempts),
      ...(lane === "verify" && needsProdAcceptance(task) ? ["--kind", "verify"] : ["--kind", "backend"]), ...criticalArgs(task), ...preferFor(index, critical, attempts, Date.now(), pace),
      "--branch", `${lane === "verify" ? "v" : "r"}${task.id}-${lane}-${Date.now().toString(36)}`,
      "--title", `${lane === "verify" ? "V" : "R"}${task.id} · ${task.title.slice(0, 60)}`, "--task-file", file, ...pass.args];
    const outcome = launchOutcome(() => sh("node", args, { cwd: new URL("../..", import.meta.url).pathname, stdio: "pipe" }));
    // launchAll saves the state right after this, together with the launch itself.
    if (outcome.started && lane === "build" && task.issue) rememberStarted(state, task.issue);
    return outcome;
  };
  const all = verdict.launch.map(({ lane, task }) => `${lane}:${task.id}`);
  const outcome = dryRun ? { planned: all, started: all, reason: verdict.reason }
    : launchAll({ launch: verdict.launch, state, start, save: (s) => saveState(STATE, s) });
  if (queue && !dryRun) await afterPass({ queue, issuesApi, numbers: startedIssues({ tasks, threads }), state });
  const reason = verdict.launch.length ? outcome.reason : verdict.reason;
  console.log(JSON.stringify({ at: new Date().toISOString(), reason, live: verdict.live, stopped, handoffs, planned: outcome.planned, launched: outcome.started }));
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const dryRun = process.argv.includes("--dry-run");
  if (process.argv.includes("--watch")) {
    // Its own process: a long launch pass must never delay an interrupt (#215).
    if (!dryRun) keepQuotaGuard();
    // Its own process too: tells the owner when production web falls behind main.
    const webLag = () => { if (!dryRun) execFile(process.execPath, [new URL("web-lag.mjs", import.meta.url).pathname, "--alert"], { timeout: 180_000 }, (e, out, err) => { if (err.trim()) console.error(err.trim()); if (e?.killed) console.error("web-lag: timed out"); }); };
    // Its own process as well: a merge into the preview may install packages for minutes (#188).
    const preview = () => { if (!dryRun) execFile(process.execPath, [new URL("auto-preview.mjs", import.meta.url).pathname], { timeout: 30 * 60_000 }, (e, out, err) => { const text = `${out}${err}`.trim(); if (text) console.log(text); else if (e) console.error(`preview: ${oneLine(e.message)}`); }); };
    for (;;) { webLag(); preview(); try { await tick({ dryRun }); } catch (e) { console.error(e.message); } await new Promise((r) => setTimeout(r, 5 * 60_000)); }
  } else await tick({ dryRun });
}
