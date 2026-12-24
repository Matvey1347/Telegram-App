import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { stopRegisteredDevLaunchers } from "./dev-launcher-ownership.mjs";
import { conflictLines, removeWebCache, settle } from "./dev-ai-posting-preview-steps.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const run = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const put = (root, file, text) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
};
const freePort = () => new Promise((resolve) => {
  const server = createServer().listen(0, "127.0.0.1", () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

/** Stands in for the real stack: registers as a launcher and serves the web port from apps/web. */
const FAKE_LAUNCHER = `
import { createServer } from "node:http";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { registerDevLauncher } from ${JSON.stringify(new URL("./dev-launcher-ownership.mjs", import.meta.url).href)};
const ports = [Number(process.env.NEXELOQ_LOCAL_API_PORT), Number(process.env.NEXELOQ_LOCAL_WEB_PORT)];
const cached = existsSync("apps/web/.next/old");
registerDevLauncher(ports, process.cwd());
process.chdir("apps/web");
mkdirSync(".next", { recursive: true });
writeFileSync("../../../boot.json", JSON.stringify({ cached, syncHours: process.env.NEXELOQ_LOCAL_SYNC_HOURS }));
process.on("SIGTERM", () => process.exit(0));
createServer((_, response) => response.end("ok")).listen(ports[1]);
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
  return { root, worktree, ports, preview, push, state, pnpmLog };
}

test("--status lists conflicting branches apart from the merged ones and exits 2", { concurrency: true }, async () => {
  const { preview, push, state } = await previewFixture();
  push("feat-ok", "b.txt", "b\n");
  push("feat-bad", "a.txt", "mine\n");
  assert.equal(preview("feat-ok").status, 0);
  assert.equal(preview("feat-bad").status, 0);
  assert.equal(preview("--status").status, 0);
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

test("--clean-web stops the launcher, deletes only the web cache and starts the stack again", { concurrency: true, skip: process.platform === "win32" || spawnSync("lsof", ["-v"]).error }, async (t) => {
  const { root, worktree, ports, preview } = await previewFixture();
  t.after(() => stopRegisteredDevLaunchers(ports, worktree));
  const boot = () => JSON.parse(readFileSync(join(root, "home/boot.json"), "utf8"));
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

test("the web cache is kept while Next still runs and a symlink is never followed", async () => {
  const worktree = mkdtempSync(join(tmpdir(), "preview-web-"));
  put(worktree, "apps/web/.next/x", "x");
  await assert.rejects(removeWebCache(worktree, { inUse: () => true, timeoutMs: 20, intervalMs: 5 }), /ещё держит/u);
  assert.ok(existsSync(join(worktree, "apps/web/.next/x")));
  assert.equal(await removeWebCache(worktree, { inUse: () => false }), true);
  assert.equal(await removeWebCache(worktree, { inUse: () => false }), false);
  put(worktree, "elsewhere/x", "x");
  symlinkSync(join(worktree, "elsewhere"), join(worktree, "apps/web/.next"));
  await assert.rejects(removeWebCache(worktree, { inUse: () => false }), /ничего не удалено/u);
  assert.ok(existsSync(join(worktree, "elsewhere/x")));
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
