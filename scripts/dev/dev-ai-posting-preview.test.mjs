import assert from "node:assert/strict";
import { conflictsOf } from "../../tools/agents/auto-preview.mjs";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findRegisteredDevLaunchers, stopRegisteredDevLaunchers } from "./dev-launcher-ownership.mjs";
import { conflictLines, removeWebCache, settle } from "./dev-ai-posting-preview-steps.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const run = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const put = (root, file, text) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
};
const noLsof = process.platform === "win32" || Boolean(spawnSync("lsof", ["-v"]).error);
const freePort = () => new Promise((resolve) => {
  const server = createServer().listen(0, "127.0.0.1", () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

/** Stands in for the real stack: registers as a launcher and serves the web port from apps/web. */
const FAKE_LAUNCHER = `
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { registerDevLauncher } from ${JSON.stringify(new URL("./dev-launcher-ownership.mjs", import.meta.url).href)};
const ports = [Number(process.env.NEXELOQ_LOCAL_API_PORT), Number(process.env.NEXELOQ_LOCAL_WEB_PORT)];
const cached = existsSync("apps/web/.next/old");
registerDevLauncher(ports, process.cwd());
mkdirSync("apps/web/.next", { recursive: true });
process.chdir("apps/web");
writeFileSync("../../../boot.json", JSON.stringify({ cached, syncHours: process.env.NEXELOQ_LOCAL_SYNC_HOURS }));
const server = createServer((_, response) => response.end("ok"));
if (!existsSync("../../../api-first")) server.listen(ports[1]);
// With a "with-api" file the real API supervisor runs too, as in the real launcher ("old" is one without build status).
const apiLog = openSync("../../../api.log", "a");
const api = existsSync("../../../with-api") && spawn(process.execPath, ["../../scripts/dev/dev-api-supervisor.mjs"], {
  stdio: ["ignore", apiLog, apiLog], detached: true,
  env: { ...process.env, PORT: String(ports[0]), TELEGRAM_DEV_MANAGED_LAUNCH: "1", API_DEV_STATUS_FILE: readFileSync("../../../with-api", "utf8") },
});
if (api) process.on("SIGTERM", () => { api.once("exit", () => process.exit(0)); api.kill("SIGTERM"); });
// With "api-first" the web waits for the API and everything stops when it never answers, as in the real launcher.
if (existsSync("../../../api-first")) {
  const deadline = Date.now() + 5000;
  const answers = () => fetch("http://127.0.0.1:" + ports[0] + "/api/health").then(() => true, () => false);
  while (!(await answers()) && Date.now() < deadline) await new Promise((done) => setTimeout(done, 100));
  if (await answers()) server.listen(ports[1]);
  else { api.once("exit", () => process.exit(1)); api.kill("SIGTERM"); }
}
// With a "takeover" file another checkout grabs the port the moment this stack stops.
process.on("SIGTERM", async () => {
  if (api) return;
  if (!existsSync("../../../takeover")) process.exit(0);
  const cwd = readFileSync("../../../takeover", "utf8");
  server.closeAllConnections();
  server.close(async () => {
    spawn(process.execPath, ["scripts/dev/dev-ai-posting.mjs"], { cwd, detached: true, stdio: "ignore" }).unref();
    while (!(await fetch("http://localhost:" + ports[1]).catch(() => null))) await new Promise((done) => setTimeout(done, 50));
    process.exit(0);
  });
});
`;

/** Stands in for `nest start --watch`: like the real type checker it knows packages/shared only as it was when it started. */
const FAKE_NEST = `
const { existsSync, readFileSync, appendFileSync, watch } = require("node:fs");
const { createServer } = require("node:http");
const shared = readFileSync("../../packages/shared/src/index.ts", "utf8").trim();
appendFileSync("../../../nest.log", shared + "\\n");
let server;
const build = () => {
  console.log(" Info  Webpack is building your sources...");
  if (existsSync("../../../hold")) return void setTimeout(build, 50);
  const needed = readFileSync("src/main.ts", "utf8").match(/needs (\\w+)/)?.[1];
  if (needed && !shared.includes(needed)) {
    console.log("\\x1b[31mERROR\\x1b[39m in \\x1b[1m./src/main.ts:1:1\\x1b[22m\\nTS2305: Module '@telegram-system/shared' has no exported member '" + needed + "'.");
    return console.log("webpack 5.0.0 compiled with \\x1b[31m1 error\\x1b[39m in 1 ms");
  }
  console.log("webpack 5.0.0 compiled \\x1b[32msuccessfully\\x1b[39m in 1 ms");
  // Nest starts the server anew after every good build, so every one of them ends with this line.
  const ready = () => console.log("[api] Ready on http://localhost:" + process.env.PORT + "/api");
  if (server) return ready();
  server = createServer((_, response) => response.end(shared)).listen(Number(process.env.PORT), ready);
};
build();
watch("src", build);
`;

/** A temporary preview home with its own origin, ports and a recording \`pnpm\`; the real stand is never reached. */
async function previewFixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "preview-cli-")));
  const origin = join(root, "origin.git");
  const agent = join(root, "agent");
  const worktree = join(root, "home", "worktree");
  run(root, "init", "--bare", "-b", "main", origin);
  run(root, "clone", origin, agent);
  put(agent, ".gitignore", ".next\nnode_modules\n");
  mkdirSync(join(agent, "scripts/dev"), { recursive: true });
  for (const file of ["dev-api-supervisor.mjs", "dev-api-build-status.mjs", "dev-process-termination.mjs", "dev-launcher-ownership.mjs"]) copyFileSync(join(here, file), join(agent, "scripts/dev", file));
  put(agent, "a.txt", "base\n");
  put(agent, "apps/api/src/main.ts", "main\n");
  put(agent, "packages/shared/src/index.ts", "one\n");
  put(agent, "scripts/dev/dev-ai-posting.mjs", FAKE_LAUNCHER);
  run(agent, "add", "."); run(agent, "commit", "-m", "base"); run(agent, "push", "origin", "HEAD:main");
  mkdirSync(join(root, "home"));
  run(root, "clone", origin, worktree); run(worktree, "checkout", "-b", "local-preview");
  put(worktree, "apps/api/node_modules/@nestjs/cli/bin/nest.js", FAKE_NEST);
  put(root, "bin/pnpm", `#!/bin/sh\necho "$PWD: $*" >> "${root}/pnpm.log"\n[ ! -e "${root}/pnpm-fails" ]\n`);
  chmodSync(join(root, "bin/pnpm"), 0o755);
  const ports = [await freePort(), await freePort()];
  const env = {
    ...process.env,
    PATH: `${join(root, "bin")}${delimiter}${process.env.PATH}`,
    NEXELOQ_LOCAL_PREVIEW_HOME: join(root, "home"),
    NEXELOQ_LOCAL_API_PORT: String(ports[0]),
    NEXELOQ_LOCAL_WEB_PORT: String(ports[1]),
    NEXELOQ_LOCAL_ENV_FILE: join(root, "none.env"),
  };
  delete env.NEXELOQ_LOCAL_SYNC_HOURS;
  const preview = (...args) => spawnSync(process.execPath, [join(here, "dev-ai-posting-preview.mjs"), ...args], { env, encoding: "utf8", timeout: 60_000 });
  const push = (branch, file, text) => {
    run(agent, "fetch", "origin"); run(agent, "checkout", "-B", "work", "origin/main");
    put(agent, file, text);
    run(agent, "add", "."); run(agent, "commit", "-m", branch); run(agent, "push", "-f", "origin", `HEAD:refs/heads/${branch}`);
  };
  const state = () => JSON.parse(readFileSync(join(root, "home/state.json"), "utf8"));
  const pnpmLog = () => (existsSync(join(root, "pnpm.log")) ? readFileSync(join(root, "pnpm.log"), "utf8") : "");
  /** Another checkout with the same launcher, outside the preview home. */
  const otherCopy = () => {
    const other = join(root, "elsewhere", "copy");
    put(other, "scripts/dev/dev-ai-posting.mjs", FAKE_LAUNCHER);
    mkdirSync(join(other, "apps/web"), { recursive: true });
    return other;
  };
  const boot = () => JSON.parse(readFileSync(join(root, "home/boot.json"), "utf8"));
  const withApi = (statusFile = join(root, "home/api-build.json")) => put(root, "home/with-api", statusFile);
  const nestStarts = () => readFileSync(join(root, "home/nest.log"), "utf8").trim().split("\n");
  const api = async () => (await fetch(`http://127.0.0.1:${ports[0]}/api/health`)).text();
  /** Waits for a phase of the API build; the limit only has to outlast a loaded machine. */
  const phase = async (wanted) => {
    const file = join(root, "home/api-build.json"), log = join(root, "home/api.log");
    const deadline = Date.now() + 60_000;
    let last;
    while (Date.now() < deadline) {
      if (existsSync(file)) last = JSON.parse(readFileSync(file, "utf8")).phase;
      if (last === wanted) return;
      await new Promise((done) => setTimeout(done, 100));
    }
    const tail = existsSync(log) ? readFileSync(log, "utf8").split("\n").slice(-30).join("\n") : "(no log)";
    assert.fail(`the API never became ${wanted}, last phase: ${last ?? "none"}\n${tail}`);
  };
  return { root, worktree, ports, env, preview, push, state, pnpmLog, otherCopy, boot, withApi, nestStarts, api, phase };
}

test("--status lists conflicting branches apart from the merged ones and exits 2", { concurrency: true }, async () => {
  const { worktree, preview, push, state } = await previewFixture();
  push("feat-ok", "b.txt", "b\n");
  push("feat-bad", "a.txt", "mine\n");
  assert.equal(preview("feat-ok").status, 0);
  assert.equal(preview("feat-bad").status, 0);
  assert.equal(preview("--status").status, 0);
  // The conflicting branch was already on the stand; main must replace it.
  push("main", "a.txt", "main\n");
  const refresh = preview("--refresh");
  assert.equal(refresh.status, 0, refresh.stderr);
  assert.match(refresh.stdout, /!!! КОНФЛИКТ, НЕ ВЛИТО веток: 1/u);
  assert.deepEqual(state().refs.map((ref) => [ref.name, ref.conflict?.files]), [["feat-ok", undefined], ["feat-bad", ["a.txt"]]]);
  const status = preview("--status");
  assert.equal(status.status, 2);
  assert.match(status.stdout, /влито: feat-ok;/u);
  assert.match(status.stdout, /!!! {3}feat-bad: с 20\S+, файлы: a\.txt/u);
  assert.equal(readFileSync(join(worktree, "a.txt"), "utf8"), "main\n");
  put(worktree, "untracked.txt", "owner\n");
  put(worktree, "a.txt", "edited by owner\n");
  const dirty = preview("--status");
  assert.equal(dirty.status, 2);
  assert.match(dirty.stdout, /!!! {3}feat-bad: с 20\S+, файлы: a\.txt/u);
  assert.match(dirty.stdout, /незакоммиченные.*untracked\.txt/u);
  assert.equal(readFileSync(join(worktree, "untracked.txt"), "utf8"), "owner\n");
  assert.equal(readFileSync(join(worktree, "a.txt"), "utf8"), "edited by owner\n");
});

test("a refused merge names its files for auto-preview.mjs and leaves the stand alone", { concurrency: true }, async () => {
  const { worktree, preview, push, state } = await previewFixture();
  push("feat-a", "a.txt", "one\n");
  push("feat-b", "a.txt", "two\n");
  assert.equal(preview("feat-a").status, 0);
  const refused = preview("feat-b");
  assert.equal(refused.status, 1);
  assert.deepEqual(conflictsOf(refused.stderr), ["a.txt"]);
  assert.equal(readFileSync(join(worktree, "a.txt"), "utf8"), "one\n");
  assert.deepEqual(state().refs.map((ref) => ref.name), ["feat-a"]);
  assert.equal(conflictsOf(preview("missing").stderr), null);
});

test("branch conflicts do not hold main and status clears after reconciliation", { concurrency: true }, async () => {
  const { worktree, preview, push, state } = await previewFixture();
  push("feat-old", "a.txt", "old\n");
  push("feat-a", "a.txt", "old\n");
  push("feat-b", "packages/shared/src/index.ts", "b\n");
  for (const name of ["feat-old", "feat-a", "feat-b"]) assert.equal(preview(name).status, 0);
  push("main", "a.txt", "old\n");
  push("main", "a.txt", "later\n");
  run(worktree, "push", "origin", "--delete", "feat-old");
  push("feat-a", "packages/shared/src/index.ts", "a says\n");
  push("feat-b", "packages/shared/src/index.ts", "b says\n");
  assert.equal(preview("--refresh").status, 0);
  assert.equal(readFileSync(join(worktree, "a.txt"), "utf8"), "later\n");
  assert.equal(state().held, undefined);
  assert.equal(preview("--status").status, 2);
  assert.match(preview("--status").stdout, /feat-b:.*packages\/shared\/src\/index\.ts/u);
  push("feat-b", "packages/shared/src/index.ts", "a says\n");
  assert.equal(preview("--refresh").status, 0);
  assert.equal(preview("--status").status, 0);
});

test("a shared change is rebuilt before success; a failed build stays pending and does not block the next merge", { concurrency: true }, async () => {
  const { root, worktree, preview, push, state, pnpmLog } = await previewFixture();
  push("feat-shared", "packages/shared/src/index.ts", "two\n");
  writeFileSync(join(root, "pnpm-fails"), "");
  const failed = preview("feat-shared");
  assert.equal(failed.status, 1);
  assert.doesNotMatch(failed.stdout, /✓/u);
  assert.equal(state().pending.shared, true);
  push("feat-b", "b.txt", "b\n");
  assert.equal(preview("feat-b").status, 1);
  assert.deepEqual(state().refs.map((ref) => ref.name), ["feat-shared", "feat-b"]);
  rmSync(join(root, "pnpm-fails"));
  const retried = preview("--refresh");
  assert.equal(retried.status, 0, retried.stderr);
  assert.equal(state().pending, undefined);
  assert.equal(pnpmLog(), `${worktree}: --filter @telegram-system/shared build\n`.repeat(3));
  assert.equal(run(worktree, "status", "--porcelain"), "");
});

test("a shared change restarts only the API and is reported once the new build answers", { concurrency: true, skip: noLsof }, async (t) => {
  const { worktree, ports, preview, push, state, boot, withApi, nestStarts, api, phase } = await previewFixture();
  t.after(() => stopRegisteredDevLaunchers(ports, worktree));
  withApi();
  assert.equal(preview("--start").status, 0);
  await phase("ready");
  const [launcher] = findRegisteredDevLaunchers(ports, worktree);
  push("feat-web", "b.txt", "b\n");
  assert.equal(preview("feat-web").status, 0);
  assert.deepEqual(nestStarts(), ["one"], "no shared change, no restart");
  push("feat-shared", "packages/shared/src/index.ts", "one two\n");
  const merged = preview("feat-shared");
  assert.equal(merged.status, 0, merged.stderr);
  assert.match(merged.stdout, /API[^\n]*собран[^]*✓/u);
  assert.equal(await api(), "one two");
  assert.deepEqual(nestStarts(), ["one", "one two"]);
  assert.deepEqual(findRegisteredDevLaunchers(ports, worktree), [launcher], "the launcher and the web stay up");
  assert.equal(boot().cached, false);
  assert.equal(state().pending, undefined);
  assert.equal(preview("--status").status, 0);
});

test("a failed API build is named by the merge and by --status until a build succeeds", { concurrency: true, skip: noLsof }, async (t) => {
  const { worktree, ports, preview, push, state, withApi, nestStarts, phase } = await previewFixture();
  t.after(() => stopRegisteredDevLaunchers(ports, worktree));
  withApi();
  assert.equal(preview("--start").status, 0);
  await phase("ready");
  push("feat-shared", "packages/shared/src/index.ts", "one two\n");
  put(worktree, "apps/api/src/main.ts", "needs three\n");
  run(worktree, "commit", "-am", "local");
  await phase("failed");
  const merged = preview("feat-shared");
  assert.equal(merged.status, 1);
  assert.doesNotMatch(merged.stdout, /✓/u);
  const failure = /!!! СБОРКА API УПАЛА[^]*src\/main\.ts:1:1[^]*TS2305[^\n]*three/u;
  assert.match(merged.stderr, failure);
  assert.deepEqual(state().refs, [{ kind: "branch", name: "feat-shared" }]);
  assert.equal(state().pending, undefined, "the restart is done: later refreshes do not repeat it");
  const status = preview("--status");
  assert.equal(status.status, 2);
  assert.match(status.stdout, failure);
  assert.equal(preview("--refresh").status, 0);
  assert.equal(nestStarts().length, 2);
  put(worktree, "apps/api/src/main.ts", "needs two\n");
  run(worktree, "commit", "-am", "fixed");
  await phase("ready");
  assert.equal(preview("--status").status, 0);
});

test("the API is ready again after a second build on top of a running one", { concurrency: true, skip: noLsof }, async (t) => {
  const { worktree, ports, preview, withApi, phase } = await previewFixture();
  t.after(() => stopRegisteredDevLaunchers(ports, worktree));
  withApi();
  assert.equal(preview("--start").status, 0);
  await phase("ready");
  // One saved file may make two builds (Linux reports a write in two steps), and each must end as ready.
  put(worktree, "apps/api/src/main.ts", "needs three\n");
  await phase("failed");
  put(worktree, "apps/api/src/main.ts", "needs one\n");
  await phase("ready");
});

test("other preview commands work while a merge waits for the API build", { concurrency: true, skip: noLsof }, async (t) => {
  const { root, worktree, ports, env, preview, push, withApi, nestStarts, phase } = await previewFixture();
  t.after(() => stopRegisteredDevLaunchers(ports, worktree));
  withApi();
  assert.equal(preview("--start").status, 0);
  await phase("ready");
  push("feat-shared", "packages/shared/src/index.ts", "one two\n");
  put(root, "home/hold", "");
  const merging = spawn(process.execPath, [join(here, "dev-ai-posting-preview.mjs"), "feat-shared"], { env, stdio: "ignore" });
  const merged = new Promise((done) => merging.once("exit", done));
  while (nestStarts().length < 2) await new Promise((done) => setTimeout(done, 50));
  assert.equal(preview("--status").status, 0);
  assert.equal(merging.exitCode, null, "the merge still waits for its build");
  rmSync(join(root, "home/hold"));
  assert.equal(await merged, 0);
});

test("a full restart for dependencies also confirms the API build", { concurrency: true, skip: noLsof }, async (t) => {
  const { root, worktree, ports, preview, push, withApi, phase } = await previewFixture();
  t.after(() => stopRegisteredDevLaunchers(ports, worktree));
  withApi();
  put(root, "home/api-first", "");
  assert.equal(preview("--start").status, 0);
  await phase("ready");
  push("feat-deps", "pnpm-lock.yaml", "lock\n");
  put(worktree, "apps/api/src/main.ts", "needs three\n");
  run(worktree, "commit", "-am", "local");
  const merged = preview("feat-deps");
  const failure = /!!! СБОРКА API УПАЛА[^]*TS2305[^\n]*three/u;
  assert.equal(merged.status, 1);
  assert.match(merged.stderr, failure);
  // The launcher gives up and stops the supervisor; the reason must outlive it.
  while (findRegisteredDevLaunchers(ports, worktree).length) await new Promise((done) => setTimeout(done, 100));
  const status = preview("--status");
  assert.equal(status.status, 2);
  assert.match(status.stdout, failure);
});

test("a stack started before the API could report its build is not touched, and --start resolves it", { concurrency: true, skip: noLsof }, async (t) => {
  const { worktree, ports, preview, push, state, pnpmLog, withApi, nestStarts, api, phase } = await previewFixture();
  t.after(() => stopRegisteredDevLaunchers(ports, worktree));
  withApi("");
  assert.equal(preview("--start").status, 0);
  push("feat-shared", "packages/shared/src/index.ts", "one two\n");
  for (const args of [["feat-shared"], ["--refresh"]]) {
    const result = preview(...args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /--start/u);
  }
  assert.equal(pnpmLog().split("shared build").length, 2, "shared is built once");
  assert.deepEqual(state().pending, { install: false, shared: false, api: true, restart: false });
  assert.deepEqual(nestStarts(), ["one"]);
  withApi();
  const started = preview("--start");
  assert.equal(started.status, 0, started.stderr);
  await phase("ready");
  assert.equal(await api(), "one two");
  assert.equal(state().pending, undefined);
});

test("--clean-web stops the launcher, deletes only the web cache and starts the stack again", { concurrency: true, skip: noLsof }, async (t) => {
  const { root, worktree, ports, preview, boot } = await previewFixture();
  t.after(() => stopRegisteredDevLaunchers(ports, worktree));
  put(worktree, "apps/web/.next/old", "stale");
  put(root, "home/keep.txt", "keep");
  assert.equal(preview("--start").status, 0);
  assert.equal(boot().cached, true);
  const cleaned = preview("--clean-web");
  assert.equal(cleaned.status, 0, cleaned.stderr);
  assert.match(cleaned.stdout, /Stopped previous local dev launchers/u);
  assert.deepEqual(boot(), { cached: false, syncHours: "0" });
  assert.ok(existsSync(join(root, "home/keep.txt")));
  assert.equal(run(worktree, "status", "--porcelain"), "");
});

test("a failed web cleanup is reported but does not leave the stand down", { concurrency: true, skip: noLsof || process.getuid?.() === 0 }, async (t) => {
  const { worktree, ports, preview } = await previewFixture();
  const locked = join(worktree, "apps/web/.next/locked");
  t.after(() => { chmodSync(locked, 0o755); return stopRegisteredDevLaunchers(ports, worktree); });
  put(worktree, "apps/web/.next/locked/file", "stale");
  assert.equal(preview("--start").status, 0);
  chmodSync(locked, 0o555);
  assert.equal(preview("--clean-web").status, 1);
  assert.equal((await fetch(`http://localhost:${ports[1]}`)).status, 200);
});

test("every start and restart of the stand keeps the scheduled database sync off", { concurrency: true, skip: noLsof }, async (t) => {
  const { root, worktree, ports, env, preview, push, boot } = await previewFixture();
  t.after(() => stopRegisteredDevLaunchers(ports, worktree));
  const bootedBy = (...args) => {
    rmSync(join(root, "home/boot.json"), { force: true });
    const result = preview(...args);
    assert.equal(result.status, 0, result.stderr);
    return boot().syncHours;
  };
  assert.equal(bootedBy("--start"), "0");
  push("feat-deps", "pnpm-lock.yaml", "lock\n");
  assert.equal(bootedBy("feat-deps"), "0", "restart after a dependency change");
  push("feat-prisma", "apps/api/prisma/schema.prisma", "model\n");
  assert.equal(bootedBy("feat-prisma"), "0", "restart after a Prisma change");
  env.NEXELOQ_LOCAL_SYNC_HOURS = "12";
  assert.equal(bootedBy("--start"), "12", "an explicit value still wins");
});

test("a copy that grabs the port between the cleanup and the start is refused, not stopped", { concurrency: true, skip: noLsof }, async (t) => {
  const { root, worktree, ports, preview, otherCopy } = await previewFixture();
  const other = otherCopy();
  t.after(async () => {
    rmSync(join(root, "home/takeover"), { force: true });
    for (const path of [worktree, other]) await stopRegisteredDevLaunchers(ports, path);
  });
  put(worktree, "apps/web/.next/old", "stale");
  assert.equal(preview("--start").status, 0);
  writeFileSync(join(root, "home/takeover"), other);
  const cleaned = preview("--clean-web");
  assert.equal(cleaned.status, 1, cleaned.stdout);
  assert.match(cleaned.stderr, /занят стеком не из превью \(.*elsewhere\/copy\), он не остановлен/u);
  const running = findRegisteredDevLaunchers(ports, other);
  assert.equal(running.length, 1);
  // From the start the port is foreign: nothing is touched. Only an explicit --start switches the stand.
  assert.match(preview("--clean-web").stderr, /ничего не тронуто/u);
  assert.deepEqual(findRegisteredDevLaunchers(ports, other), running);
  rmSync(join(root, "home/takeover"));
  assert.equal(preview("--start").status, 0);
  assert.deepEqual(findRegisteredDevLaunchers(ports, other), []);
  assert.equal(findRegisteredDevLaunchers(ports, worktree).length, 1);
});

/** A preview home with a real worktree, and another copy whose cache must survive. */
function cacheFixture(branch = "local-preview") {
  const home = mkdtempSync(join(tmpdir(), "preview-web-"));
  const worktree = join(home, "worktree");
  mkdirSync(worktree);
  run(worktree, "init", "-b", branch);
  const other = join(home, "other");
  put(other, "apps/web/.next/x", "x");
  return { home, worktree, other, survived: () => existsSync(join(other, "apps/web/.next/x")) };
}
const idle = { inUse: () => false };

test("the web cache is deleted only once Next has let it go", async () => {
  const { home, worktree } = cacheFixture();
  put(worktree, "apps/web/.next/x", "x");
  await assert.rejects(removeWebCache(home, { inUse: () => true, timeoutMs: 20, intervalMs: 5 }), /ещё держит/u);
  assert.ok(existsSync(join(worktree, "apps/web/.next/x")));
  assert.equal(await removeWebCache(home, idle), true);
  assert.equal(existsSync(join(worktree, "apps/web/.next")), false);
  assert.equal(await removeWebCache(home, idle), false);
});

test("a link anywhere on the way to the web cache never deletes the cache of another copy", async () => {
  for (const linked of ["apps", "apps/web", "apps/web/.next"]) {
    const { home, worktree, other, survived } = cacheFixture();
    mkdirSync(dirname(join(worktree, linked)), { recursive: true });
    symlinkSync(join(other, linked), join(worktree, linked));
    await assert.rejects(removeWebCache(home, idle), /не обычная папка/u, linked);
    assert.ok(survived(), linked);
  }
  const { home, worktree, other, survived } = cacheFixture();
  rmSync(worktree, { recursive: true });
  run(other, "init", "-b", "local-preview");
  symlinkSync(other, worktree);
  await assert.rejects(removeWebCache(home, idle), /не worktree превью/u);
  assert.ok(survived());
});

test("a folder that is not the preview worktree is refused", async () => {
  const { home, worktree } = cacheFixture("feature");
  put(worktree, "apps/web/.next/x", "x");
  await assert.rejects(removeWebCache(home, idle), /не worktree превью/u);
  assert.ok(existsSync(join(worktree, "apps/web/.next/x")));
});

test("steps run in order install, shared, restart; a full restart replaces the API restart", async () => {
  const calls = [];
  const step = (name) => () => void calls.push(name);
  const steps = { save: () => undefined, install: step("install"), buildShared: step("shared"), restartApi: step("api"), restart: step("restart") };
  await settle({ refs: [] }, ["pnpm-lock.yaml", "packages/shared/src/index.ts"], steps);
  await settle({ refs: [] }, ["packages/shared/src/index.ts"], steps);
  await settle({ refs: [] }, ["apps/web/src/x.tsx"], steps);
  assert.deepEqual(calls, ["install", "shared", "restart", "shared", "api"]);
  assert.deepEqual(conflictLines({ refs: [{ kind: "pr", number: 1 }] }), []);
});
