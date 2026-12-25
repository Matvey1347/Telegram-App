import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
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
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { registerDevLauncher } from ${JSON.stringify(new URL("./dev-launcher-ownership.mjs", import.meta.url).href)};
const ports = [Number(process.env.NEXELOQ_LOCAL_API_PORT), Number(process.env.NEXELOQ_LOCAL_WEB_PORT)];
const cached = existsSync("apps/web/.next/old");
registerDevLauncher(ports, process.cwd());
mkdirSync("apps/web/.next", { recursive: true });
process.chdir("apps/web");
writeFileSync("../../../boot.json", JSON.stringify({ cached, syncHours: process.env.NEXELOQ_LOCAL_SYNC_HOURS }));
const server = createServer((_, response) => response.end("ok")).listen(ports[1]);
// With a "takeover" file another checkout grabs the port the moment this stack stops.
process.on("SIGTERM", async () => {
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

/** A temporary preview home with its own origin, ports and a recording \`pnpm\`; the real stand is never reached. */
async function previewFixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "preview-cli-")));
  const origin = join(root, "origin.git");
  const agent = join(root, "agent");
  const worktree = join(root, "home", "worktree");
  run(root, "init", "--bare", "-b", "main", origin);
  run(root, "clone", origin, agent);
  put(agent, ".gitignore", ".next\n");
  put(agent, "a.txt", "base\n");
  put(agent, "apps/api/src/main.ts", "main\n");
  put(agent, "packages/shared/src/index.ts", "one\n");
  put(agent, "scripts/dev/dev-ai-posting.mjs", FAKE_LAUNCHER);
  run(agent, "add", "."); run(agent, "commit", "-m", "base"); run(agent, "push", "origin", "HEAD:main");
  mkdirSync(join(root, "home"));
  run(root, "clone", origin, worktree); run(worktree, "checkout", "-b", "local-preview");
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
  return { root, worktree, ports, env, preview, push, state, pnpmLog, otherCopy, boot };
}

test("--status lists conflicting branches apart from the merged ones and exits 2", { concurrency: true }, async () => {
  const { worktree, preview, push, state } = await previewFixture();
  push("feat-ok", "b.txt", "b\n");
  push("feat-bad", "a.txt", "mine\n");
  assert.equal(preview("feat-ok").status, 0);
  assert.equal(preview("feat-bad").status, 0);
  assert.equal(preview("--status").status, 0);
  // feat-bad is tracked but not on the stand, so a refresh may go on without it.
  run(worktree, "reset", "--hard", "HEAD~1");
  push("main", "a.txt", "main\n");
  const refresh = preview("--refresh");
  assert.equal(refresh.status, 0, refresh.stderr);
  assert.match(refresh.stdout, /!!! КОНФЛИКТ, НЕ ВЛИТО веток: 1/u);
  assert.deepEqual(state().refs.map((ref) => [ref.name, ref.conflict?.files]), [["feat-ok", undefined], ["feat-bad", ["a.txt"]]]);
  const status = preview("--status");
  assert.equal(status.status, 2);
  assert.match(status.stdout, /влито: feat-ok;/u);
  assert.match(status.stdout, /!!! {3}feat-bad: с 20\S+, файлы: a\.txt/u);
});

test("a kept preview is reported once by --refresh, always by --status, and cleared by --reset", { concurrency: true }, async () => {
  const { worktree, preview, push, state } = await previewFixture();
  push("feat-bad", "a.txt", "mine\n");
  assert.equal(preview("feat-bad").status, 0);
  const head = run(worktree, "rev-parse", "HEAD");
  push("main", "a.txt", "main\n");
  const kept = /!!! ПРЕВЬЮ ОСТАВЛЕНО ПРЕЖНИМ[^]*feat-bad: конфликт с origin\/main \(a\.txt\)/u;
  assert.match(preview("--refresh").stdout, kept);
  assert.doesNotMatch(preview("--refresh").stdout, /!!!/u);
  assert.equal(run(worktree, "rev-parse", "HEAD"), head);
  const status = preview("--status");
  assert.equal(status.status, 2);
  assert.match(status.stdout, kept);
  assert.equal(preview("--reset").status, 0);
  assert.equal(state().held, undefined);
  assert.equal(preview("--status").status, 0);
});

test("a shared change is rebuilt before success; a failed build stays pending and does not block the next merge", { concurrency: true }, async () => {
  const { root, worktree, preview, push, state, pnpmLog } = await previewFixture();
  const entry = join(worktree, "apps/api/src/main.ts");
  utimesSync(entry, new Date(0), new Date(0));
  push("feat-shared", "packages/shared/src/index.ts", "two\n");
  writeFileSync(join(root, "pnpm-fails"), "");
  const failed = preview("feat-shared");
  assert.equal(failed.status, 1);
  assert.doesNotMatch(failed.stdout, /✓/u);
  assert.equal(state().pending.shared, true);
  assert.equal(statSync(entry).mtimeMs, 0);
  push("feat-b", "b.txt", "b\n");
  assert.equal(preview("feat-b").status, 1);
  assert.deepEqual(state().refs.map((ref) => ref.name), ["feat-shared", "feat-b"]);
  rmSync(join(root, "pnpm-fails"));
  const retried = preview("--refresh");
  assert.equal(retried.status, 0, retried.stderr);
  assert.equal(state().pending, undefined);
  assert.equal(pnpmLog(), `${worktree}: --filter @telegram-system/shared build\n`.repeat(3));
  assert.ok(statSync(entry).mtimeMs > 0, "the API watcher is woken up to load the new dist");
  assert.equal(run(worktree, "status", "--porcelain"), "");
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

test("steps run in order install, shared, restart; a restart replaces the API reload", async () => {
  const calls = [];
  const step = (name) => () => void calls.push(name);
  const steps = { save: () => undefined, install: step("install"), buildShared: step("shared"), reloadApi: step("reload"), restart: step("restart") };
  await settle({ refs: [] }, ["pnpm-lock.yaml", "packages/shared/src/index.ts"], steps);
  await settle({ refs: [] }, ["packages/shared/src/index.ts"], steps);
  await settle({ refs: [] }, ["apps/web/src/x.tsx"], steps);
  assert.deepEqual(calls, ["install", "shared", "restart", "shared", "reload"]);
  assert.deepEqual(conflictLines({ refs: [{ kind: "pr", number: 1 }] }), []);
});
