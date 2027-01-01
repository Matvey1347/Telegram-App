#!/usr/bin/env node
// Development-only commands for the Issue queue, no model calls.
//   labels              create or update the labels
//   status <n> <status> set the status label (executors use this)
//   close <n>           write the cost and close a checked Issue
//   comment <n> <text>  add a comment (executors and verifiers)
//   link <n> <pr>       add a PR to the Issue's pr line (branch without the task id, shared PR)
//   sync                statuses, board columns, costs, archive and the report Issue
// Add --dry-run to print the writes instead of sending them.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { STATUSES, costLabel, costLine, costOf, deployTargets, inQueue, labelSet, labelValue, mergeQueue, nextStatus, prsOf, reportBody, taskIdOf, toArchive, when, withLabel } from "./issue-queue.mjs";
import { boardMove, isLed, liveThreads, manualAbandoned, mergeFinished, prCode } from "./issue-lifecycle.mjs";
import { readConfig } from "./usage-collect.mjs";

const STATE_DIR = process.env.NEXELOQ_AGENT_STATE ?? join(homedir(), ".config", "nexeloq-agents");
const STATE = join(STATE_DIR, "issues-state.json");
export const QUEUE_FILE = join(STATE_DIR, "issue-queue.json");
const STAND = join(STATE_DIR, "local-preview", "worktree");
const HEALTH = { api: "https://api.nexeloq.com/api/health", web: "https://www.nexeloq.com/health", groshly: "https://groshly.nexeloq.com/health" };
const ROOT = new URL("../..", import.meta.url).pathname;
const T3_PROJECT = "f4c3cccd-2e33-4f32-9d94-b3a3b71bc7d1";
const REPORT_TITLE = "Отчёт: что на localhost и на проде";

const git = (args, cwd = ROOT, opts = {}) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], ...opts });
const read = (file, fallback) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : fallback);
function write(file, data) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(data), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

// The token comes from the git credential helper and never leaves this process.
export function client({ dryRun = false } = {}) {
  const token = /^password=(.*)$/m.exec(git(["credential", "fill"], ROOT, { input: "protocol=https\nhost=github.com\n\n" }))?.[1];
  const repo = /github\.com[/:]([^/]+\/[^/.\s]+)/.exec(git(["remote", "get-url", "origin"]))?.[1];
  if (!token || !repo) throw new Error("no GitHub credential or remote");
  // config.json "issuesRepo" keeps Issues in another repository, e.g. a private one;
  // pull requests are always read from the code repository.
  const issuesRepo = readConfig().issuesRepo ?? repo;
  const call = async (path, { method = "GET", body, code = false } = {}) => {
    if (dryRun && method !== "GET") { console.log(method, path, String(JSON.stringify(body)).slice(0, 200)); return {}; }
    const r = await fetch(`https://api.github.com/repos/${code || path.startsWith("/pulls") ? repo : issuesRepo}${path}`, { method, headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" }, body: body && JSON.stringify(body) });
    if (!r.ok) throw Object.assign(new Error(`GitHub ${r.status} ${method} ${path}`), { status: r.status });
    return r.status === 204 ? null : r.json();
  };
  const all = async (path, opts) => {
    const out = [];
    for (let page = 1; ; page++) {
      const rows = await call(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`, opts);
      out.push(...rows);
      if (rows.length < 100) return out;
    }
  };
  const graphql = async (query, variables) => {
    if (dryRun && query.startsWith("mutation")) { console.log("graphql", JSON.stringify(variables)); return {}; }
    const r = await fetch("https://api.github.com/graphql", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ query, variables }) });
    const { data, errors } = r.ok ? await r.json() : {};
    if (!data || errors) throw new Error(`GitHub GraphQL ${r.status}: ${errors?.[0]?.message ?? "no data"}`);
    return data;
  };
  return { repo: issuesRepo, call, all, graphql };
}

export const queueIssues = (gh) => gh.all("/issues?state=all&labels=queue");

async function labels(gh) {
  const have = new Map((await gh.all("/labels")).map((l) => [l.name, l]));
  for (const l of labelSet()) {
    const old = have.get(l.name);
    if (!old) await gh.call("/labels", { method: "POST", body: l });
    else if (old.color !== l.color || old.description !== l.description) await gh.call(`/labels/${encodeURIComponent(l.name)}`, { method: "PATCH", body: { color: l.color, description: l.description } });
  }
}

export async function setStatus(gh, issue, status) {
  if (!STATUSES[status]) throw new Error(`unknown status ${status}; use ${Object.keys(STATUSES).join(", ")}`);
  await gh.call(`/issues/${issue.number}/labels`, { method: "PUT", body: { labels: withLabel(issue, "status", status) } });
}
// The hidden key makes a repeated write harmless: after a failure in the middle, the
// next pass finds the comment and only finishes the rest.
async function commentOnce(gh, n, key, body) {
  const mark = `<!-- ${key} -->`;
  if ((await gh.all(`/issues/${n}/comments`)).some((c) => c.body?.includes(mark))) return;
  await gh.call(`/issues/${n}/comments`, { method: "POST", body: { body: `${body}\n\n${mark}` } });
}

// The `<!-- pr: … -->` line of the body, which links a PR that the branch name does not.
export async function linkPr(gh, issue, number) {
  if (!Number.isInteger(number) || number <= 0) throw new Error("link needs a PR number");
  const body = issue.body ?? "";
  const line = /^<!-- pr: *(.*?) *-->/m.exec(body);
  const have = (line?.[1].match(/\d+/g) ?? []).map(Number);
  if (have.includes(number)) return;
  const mark = `<!-- pr: ${[...have, number].join(", ")} -->`;
  await gh.call(`/issues/${issue.number}`, { method: "PATCH", body: { body: line ? body.replace(line[0], mark) : `${body.trimEnd()}\n\n${mark}` } });
}

// Issues whose executor has started leave `new`. An executor may set its own status at
// any moment, so `new` is removed alone (404: it is already gone) and `in-progress`
// gives way to any other status found afterwards. Returns the numbers to try again.
export async function markStarted(gh, numbers, warn = console.error) {
  const failed = [];
  const remove = (n, status) => gh.call(`/issues/${n}/labels/${encodeURIComponent(`status:${status}`)}`, { method: "DELETE" });
  for (const n of numbers) {
    try {
      const statuses = async () => (await gh.call(`/issues/${n}`)).labels.map((l) => l.name ?? l).filter((l) => l.startsWith("status:"));
      if ((await statuses()).includes("status:new")) await remove(n, "new").catch((e) => { if (e.status !== 404) throw e; });
      if (!(await statuses()).length) await gh.call(`/issues/${n}/labels`, { method: "POST", body: { labels: ["status:in-progress"] } });
      if ((await statuses()).length > 1) await remove(n, "in-progress").catch((e) => { if (e.status !== 404) throw e; });
    } catch (e) { failed.push(n); warn(`issue ${n}: ${e.message}`); }
  }
  return failed;
}

// The comment comes before the status, so a failure between them repeats the step.
export async function advance(gh, issue, { merged, next, contains, times, now = Date.now() }) {
  const code = merged.map((pr) => pr.number).sort((a, b) => a - b).join(",");
  // A reopened Issue with new code starts its times again.
  const row = times[issue.number]?.code === code ? times[issue.number] : (times[issue.number] = { code });
  if (!row.localhost && merged.every((pr) => contains("localhost", pr.sha) === true)) row.localhost = now;
  if (next === "on-prod") row.prod ??= now;
  await commentOnce(gh, issue.number, `${next}:${code}`, next === "on-prod" ? `На проде с ${when(row.prod)}. Осталась проверка.` : `На localhost с ${when(row.localhost)}.`);
  await setStatus(gh, issue, next);
}

async function runningVersions() {
  const out = {};
  for (const [name, url] of Object.entries(HEALTH)) {
    try {
      const { version } = await (await fetch(url, { signal: AbortSignal.timeout(15_000) })).json();
      if (/^[0-9a-f]{40}$/.test(version ?? "")) out[name] = version;
    } catch {}
  }
  try { out.localhost = git(["rev-parse", "HEAD"], STAND).trim(); } catch {}
  return out;
}

// true/false from git, null when the version or the commit is unknown here.
function containsIn(versions) {
  return (place, sha) => {
    if (!versions[place]) return null;
    try { git(["merge-base", "--is-ancestor", sha, versions[place]]); return true; } catch (e) { return e.status === 1 ? false : null; }
  };
}

async function reviewRounds(gh, prs) {
  let rounds = 0;
  for (const pr of prs) rounds += (await gh.all(`/issues/${pr.number}/comments`, { code: true })).filter((c) => /\b(REQUEST CHANGES|APPROVED?)\b/.test(c.body)).length;
  return rounds;
}

// The sum is saved before the first write, so a repeat after a failure uses the same
// sum in the comment, the label and the report.
export async function writeCost(gh, issue, prs, usage, state, save = () => {}) {
  let cost = state.costs[issue.number];
  if (cost?.closedAt !== issue.closed_at) {
    const fresh = costOf(usage.perTask?.[taskIdOf(issue)], usage.recent, await reviewRounds(gh, prs));
    if (!fresh) return;
    cost = state.costs[issue.number] = { ...fresh, closedAt: issue.closed_at, written: false };
    save();
  }
  await commentOnce(gh, issue.number, `cost:${issue.closed_at}`, costLine(cost));
  await gh.call(`/issues/${issue.number}/labels`, { method: "PUT", body: { labels: withLabel(issue, "cost", costLabel(cost)) } });
  cost.written = true;
  save();
}

// Two passes save spend, the dispatcher and the Progress site; the later one is used.
const latestUsage = () => ["dispatch-usage.json", "usage-state.json"].map((f) => read(join(STATE_DIR, f), {})).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
// An Issue closed without any recorded spend is tried for a day, then left without a cost.
const COST_TRY_MS = 86_400_000;

// Issue and file tasks together, for the dispatcher.
export async function loadQueue(gh, fileTasks) {
  return mergeQueue(await queueIssues(gh), fileTasks).tasks;
}

// null when T3 cannot be asked: then nothing is moved on "no thread works on it".
function listThreads() {
  try {
    const out = execFileSync("t3", ["thread", "list", "--project", T3_PROJECT, "--json"], { encoding: "utf8", maxBuffer: 64 << 20, env: { ...process.env, PATH: `${homedir()}/.local/bin:/opt/homebrew/bin:${process.env.PATH}` } });
    return liveThreads(JSON.parse(out));
  } catch (e) { console.error(`threads not read: ${e.message.slice(0, 100)}`); return null; }
}

// Drops an abandoned "manual" and moves finished work from in-progress to merged.
export async function unstick(gh, issues, pulls, threads, now = Date.now()) {
  if (!threads) return;
  const open = issues.filter((i) => inQueue(i) && i.state === "open");
  const prs = prsOf(open, pulls);
  for (const issue of open) {
    const { open: openPrs, merged } = prs.get(taskIdOf(issue));
    const led = isLed(issue, threads, [...openPrs, ...merged].map((pr) => pr.number));
    try {
      if (manualAbandoned({ issue, led, now })) {
        await gh.call(`/issues/${issue.number}/labels/manual`, { method: "DELETE" });
        issue.labels = issue.labels.filter((l) => (l.name ?? l) !== "manual");
      }
      if (!mergeFinished({ issue, open: openPrs, merged, comments: [], led, now })) continue;
      const comments = await gh.all(`/issues/${issue.number}/comments`);
      if (!mergeFinished({ issue, open: openPrs, merged, comments, led, now })) continue;
      const code = prCode(merged);
      // The status goes first: the mark means "moved once", so a failed move must leave none.
      await setStatus(gh, issue, "merged");
      await commentOnce(gh, issue.number, `auto-merged:${code}`, `Все PR влиты (${code}), открытых нет, задачу никто не ведёт: статус «влито». Дальше прод и проверка.`);
      issue.labels = withLabel(issue, "status", "merged").map((name) => ({ name }));
    } catch (e) { console.error(`issue ${issue.number}: ${e.message}`); }
  }
}

// Keeps the columns of the GitHub board equal to the status labels.
export async function syncBoard(gh, issues) {
  const [owner, name] = gh.repo.split("/");
  const current = new Map();
  let columns;
  for (let after = null; ;) {
    const { repository } = await gh.graphql("query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){planningStatuses(first:20){nodes{id name}} issues(first:100,after:$after,labels:[\"queue\"]){pageInfo{hasNextPage endCursor} nodes{id number status{name}}}}}", { owner, name, after });
    columns ??= new Map(repository.planningStatuses.nodes.map((c) => [c.name, c.id]));
    for (const row of repository.issues.nodes) current.set(row.number, row);
    if (!repository.issues.pageInfo.hasNextPage) break;
    after = repository.issues.pageInfo.endCursor;
  }
  for (const issue of issues.filter(inQueue)) {
    const row = current.get(issue.number);
    const column = row && boardMove(issue, row.status?.name ?? null);
    if (!column || !columns.has(column)) continue;
    try { await gh.graphql("mutation($input:SetIssueStatusInput!){setIssueStatus(input:$input){clientMutationId}}", { input: { issueId: row.id, statusId: columns.get(column) } }); } catch (e) { console.error(`board ${issue.number}: ${e.message}`); }
  }
}

export async function sync(gh, { dryRun = false } = {}) {
  const { loadMainTasks } = await import("./progress.mjs");
  try { git(["fetch", "--quiet", "origin", "main"]); } catch {}
  const state = read(STATE, { times: {}, costs: {} });
  const save = () => { if (!dryRun) write(STATE, state); };
  let issues = await queueIssues(gh);
  const { tasks, missing } = mergeQueue(issues, loadMainTasks());
  if (!dryRun) write(QUEUE_FILE, tasks.filter((t) => t.issue).map((t) => t.id));

  const stuck = issues.some((i) => i.state === "open" && (labelValue(i, "status") === "in-progress" || i.labels.some((l) => l.name === "manual")));
  let pulls = stuck ? await gh.all("/pulls?state=all") : null;
  if (stuck) await unstick(gh, issues, pulls, listThreads());

  const waiting = issues.filter((i) => i.state === "open" && ["merged", "on-localhost"].includes(labelValue(i, "status")));
  const uncosted = issues.filter((i) => i.state === "closed" && i.state_reason !== "not_planned" && !(state.costs[i.number]?.written && state.costs[i.number].closedAt === i.closed_at) && Date.now() - Date.parse(i.closed_at) < COST_TRY_MS);
  const prs = waiting.length || uncosted.length ? prsOf([...waiting, ...uncosted], pulls ?? await gh.all("/pulls?state=all")) : new Map();
  const contains = containsIn(waiting.length ? await runningVersions() : {});
  for (const issue of waiting) {
    const { open = [], merged = [] } = prs.get(taskIdOf(issue)) ?? {};
    for (const pr of merged) pr.targets ??= deployTargets((await gh.all(`/pulls/${pr.number}/files`)).map((f) => f.filename));
    const next = nextStatus({ status: labelValue(issue, "status"), open, merged, contains });
    if (!next) continue;
    try { await advance(gh, issue, { merged, next, contains, times: state.times }); } catch (e) { console.error(`issue ${issue.number}: ${e.message}`); }
    save();
  }
  const usage = latestUsage();
  for (const issue of uncosted) {
    try {
      await writeCost(gh, issue, prs.get(taskIdOf(issue))?.merged ?? [], usage, state, save);
    } catch (e) { console.error(`issue ${issue.number}: ${e.message}`); }
  }
  for (const issue of toArchive(issues)) await gh.call(`/issues/${issue.number}/labels`, { method: "POST", body: { labels: ["archived"] } });

  if (!dryRun) issues = await queueIssues(gh);
  try { await syncBoard(gh, issues); } catch (e) { console.error(`board: ${e.message}`); }
  const migrations = read(join(STATE_DIR, "auto-preview.json"), {}).migrations ?? [];
  const body = reportBody({ issues, times: state.times, costs: state.costs, missing, migrations, prs, repo: gh.repo });
  const report = (await gh.all("/issues?state=open&labels=report"))[0];
  if (!report) await gh.call("/issues", { method: "POST", body: { title: REPORT_TITLE, body, labels: ["report"] } });
  // The first line is the time; the report is rewritten only when something else changed.
  else if (report.body?.replaceAll("\r", "").split("\n").slice(1).join("\n") !== body.split("\n").slice(1).join("\n")) await gh.call(`/issues/${report.number}`, { method: "PATCH", body: { body } });
  if (dryRun) console.log(body);
}

async function main([command, number, value]) {
  const dryRun = process.argv.includes("--dry-run");
  const gh = client({ dryRun });
  if (command === "labels") return labels(gh);
  if (command === "sync") return sync(gh, { dryRun });
  if (!["status", "close", "comment", "link"].includes(command)) throw new Error("usage: issues.mjs labels | sync | status <issue> <status> | close <issue> | comment <issue> <text> | link <issue> <pr>");
  const issue = await gh.call(`/issues/${Number(number)}`);
  if (!inQueue(issue)) throw new Error(`Issue ${number} is not in the queue`);
  if (command === "comment") {
    if (!value?.trim()) throw new Error("empty comment");
    return gh.call(`/issues/${issue.number}/comments`, { method: "POST", body: { body: value } });
  }
  if (command === "status") return setStatus(gh, issue, value);
  if (command === "link") return linkPr(gh, issue, Number(value));
  if (labelValue(issue, "status") !== "on-prod") throw new Error(`Issue ${number} is not on production yet`);
  return gh.call(`/issues/${issue.number}`, { method: "PATCH", body: { state: "closed", state_reason: "completed" } });
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href)
  main(process.argv.slice(2).filter((a) => !a.startsWith("--"))).catch((e) => { console.error(e.message); process.exit(1); });
