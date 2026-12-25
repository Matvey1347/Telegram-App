#!/usr/bin/env node
// May a PR be merged into main right now? Run it right before every merge:
//   node tools/agents/merge-window.mjs
// Exit 0 "можно", 1 "нельзя до HH:MM UTC", 2 "не удалось проверить" (treat it as "no").
// One read of the ad and VP schedule per run, through the connection already kept in the main
// checkout's .env. The session is read-only; the password reaches psql only through its environment;
// raw psql errors are never shown. No node_modules needed, so it works in a fresh worktree.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const MINUTE = 60_000;
const WINDOW_MINUTES = 30;
// Merge -> new API live, Railway 2026-12-25: 4-5 min alone, about 8 min when merges queue up.
export const DEPLOY_MARGIN_MINUTES = 15;
// Everything else blocks: a reserved ad may still be scheduled, and a published one keeps its 30 minutes after.
const NOT_BLOCKING = new Set(["DRAFT", "CANCELLED"]);
const KIND = { ad: "реклама", vp: "ВП" };

const publications = (kind, table) => `
  SELECT '${kind}' AS kind, status::text AS status, to_char("scheduledAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "scheduledAt"
  FROM "${table}"
  WHERE "scheduledAt" BETWEEN (now() AT TIME ZONE 'UTC') - interval '1 hour' AND (now() AT TIME ZONE 'UTC') + interval '1 day'`;
// The database clock decides, not the Mac's.
export const SQL = `BEGIN READ ONLY;
SELECT json_build_object(
  'now', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'rows', (SELECT coalesce(json_agg(p), '[]'::json) FROM (${publications("ad", "TelegramAdSalePlacement")}
  UNION ALL ${publications("vp", "CrossPromotionPlan")}) p));
COMMIT;
`;

export class CheckError extends Error {}

function instant(value) {
  const date = new Date(typeof value === "string" ? value : NaN);
  if (Number.isNaN(date.getTime())) throw new CheckError("база вернула непонятный ответ");
  return date;
}

/** Merging is closed from (publication - 30 min - deploy) up to (publication + 30 min). */
export function decide({ now, rows }) {
  const windows = rows
    .filter((row) => !NOT_BLOCKING.has(row.status))
    .map((row) => ({ kind: row.kind, time: instant(row.scheduledAt).getTime() }))
    .map(({ kind, time }) => ({ kind, from: time - (WINDOW_MINUTES + DEPLOY_MARGIN_MINUTES) * MINUTE, to: time + WINDOW_MINUTES * MINUTE }))
    .sort((a, b) => a.from - b.from);
  const current = windows.find(({ from, to }) => from <= now.getTime() && now.getTime() < to);
  if (!current) {
    const next = windows.find(({ from }) => from > now.getTime());
    return { allowed: true, before: next ? new Date(next.from) : null };
  }
  let end = current.to;
  for (const { from, to } of windows) if (from <= end) end = Math.max(end, to);
  return { allowed: false, until: new Date(Math.ceil(end / MINUTE) * MINUTE), kind: current.kind };
}

const mainCheckoutEnv = () =>
  join(dirname(execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()), ".env");

function connection(envFile) {
  let url;
  try {
    url = new URL(parseEnv(readFileSync(envFile ?? mainCheckoutEnv(), "utf8")).DATABASE_URL_PRODUCTION);
  } catch {
    throw new CheckError("нет DATABASE_URL_PRODUCTION в .env основной копии репозитория");
  }
  return {
    PGHOST: url.hostname,
    PGPORT: url.port || "5432",
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGSSLMODE: url.searchParams.get("sslmode") || "require",
    PGCHANNELBINDING: url.searchParams.get("channel_binding") || "prefer",
    PGCONNECT_TIMEOUT: "15",
    PGOPTIONS: "-c default_transaction_read_only=on -c statement_timeout=10s",
  };
}

export function readSchedule({ envFile, spawn = spawnSync } = {}) {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, ...connection(envFile) };
  const result = spawn("psql", ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"], { input: SQL, env, encoding: "utf8", timeout: 30_000 });
  if (result.error?.code === "ENOENT") throw new CheckError("не найден psql");
  if (result.error || result.status !== 0) throw new CheckError("база не ответила");
  let data;
  try {
    data = JSON.parse(result.stdout);
  } catch {
    throw new CheckError("база вернула непонятный ответ");
  }
  if (!Array.isArray(data?.rows)) throw new CheckError("база вернула непонятный ответ");
  return { now: instant(data.now), rows: data.rows };
}

const clock = (date, timeZone) => new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
const both = (date) => `${clock(date, "UTC")} UTC (${clock(date, "Europe/Kyiv")} Киев)`;

export async function main({ log = console.log, read = readSchedule } = {}) {
  try {
    const schedule = await read();
    const verdict = decide(schedule);
    if (!verdict.allowed) {
      log(`нельзя до ${both(verdict.until)}, причина: ${KIND[verdict.kind] ?? "публикация"} (±${WINDOW_MINUTES} минут и ${DEPLOY_MARGIN_MINUTES} минут на деплой). Сейчас ${both(schedule.now)}`);
      return 1;
    }
    log(`можно${verdict.before ? `, влить до ${both(verdict.before)}` : ", публикаций в ближайшие сутки нет"}. Сейчас ${both(schedule.now)}`);
    return 0;
  } catch (error) {
    // Only our own fixed messages: a raw error could carry the connection details.
    log(`не удалось проверить: ${error instanceof CheckError ? error.message : "внутренняя ошибка"}. Не вливай, повтори проверку`);
    return 2;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) process.exitCode = await main();
