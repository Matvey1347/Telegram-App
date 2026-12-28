import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isPublisherCheckout, launchdPlist, refreshCheckout, watchTick } from "./progress-publisher.mjs";
import { keepNewestSnapshot } from "./snapshot.mjs";

const cli = fileURLToPath(new URL("./progress.mjs", import.meta.url));
const repo = fileURLToPath(new URL("../..", import.meta.url));

test("only the primary checkout may publish; a linked worktree may not", (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "nexeloq-pub-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...a) => execFileSync("git", ["-C", join(dir, "main"), ...a], { stdio: "pipe" });
  execFileSync("git", ["init", "-q", join(dir, "main")]);
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init");
  git("worktree", "add", "-q", join(dir, "wt"));
  assert.equal(isPublisherCheckout(join(dir, "main"), {}), true);
  assert.equal(isPublisherCheckout(join(dir, "wt"), {}), false);
  assert.equal(isPublisherCheckout(join(dir, "wt"), { NEXELOQ_PUBLISHER_ROOT: join(dir, "wt") }), true);
  assert.equal(isPublisherCheckout(join(dir, "main"), { NEXELOQ_PUBLISHER_ROOT: join(dir, "wt") }), false);
});

test("watch tick: unchanged SHA is idle, moved SHA and pending publish, offline skips", () => {
  let runs = 0;
  const publish = () => { runs++; return "published"; };
  assert.equal(watchTick({ sha: "a", handledSha: "a", pending: undefined, publish }), "idle");
  assert.equal(watchTick({ sha: "a", handledSha: "a", queueEnabled: true, publish }), "published");
  assert.equal(watchTick({ sha: "", handledSha: "a", pending: undefined, publish }), "offline");
  assert.equal(runs, 1);
  assert.equal(watchTick({ sha: "b", handledSha: "a", pending: undefined, publish }), "published");
  assert.equal(watchTick({ sha: "b", handledSha: "b", pending: { reason: "deploy-failed" }, publish }), "published");
  assert.equal(runs, 3);
});

test("launchd plist polls every 5 minutes, runs once per start and keeps no logs", () => {
  const plist = launchdPlist({ node: "/n/node", script: "/r/tools/agents/progress.mjs", root: "/r", home: "/h" });
  assert.match(plist, /<integer>300<\/integer>/);
  assert.match(plist, /<string>\/bin\/sh<\/string><string>\/r\/tools\/agents\/progress-publisher-main.sh<\/string>/);
  assert.match(plist, /StandardOutPath<\/key><string>\/dev\/null/);
  assert.doesNotMatch(plist, /TOKEN|SECRET|KeepAlive/);
});

test("launchd PATH starts with the node directory and keeps the system directories", () => {
  const plist = launchdPlist({ node: "/h/.nvm/versions/node/v22/bin/node", script: "/r/p.mjs", root: "/r", home: "/h" });
  const path = plist.match(/<key>PATH<\/key><string>([^<]*)<\/string>/)[1].split(":");
  assert.equal(path[0], "/h/.nvm/versions/node/v22/bin");
  assert.deepEqual(path.slice(1), ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]);
});

test("deploy runs only from the publisher; unchanged SHA does not collect or deploy", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "nexeloq-pubcli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const calls = join(dir, "host-calls");
  const fakeHost = join(dir, "fake-host.mjs");
  writeFileSync(fakeHost, `import { appendFileSync } from "node:fs"; appendFileSync(${JSON.stringify(calls)}, process.argv.slice(2).join(" ") + "\\n");`);
  const sha = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const base = { ...process.env, HOME: dir, NEXELOQ_AGENT_STATE: dir, NEXELOQ_TASKS_REF: sha, PATH: `${dir}:${process.env.PATH}`, PROGRESS_PUBLISH_SCRIPT: fakeHost, PROGRESS_PUBLISH_SECRET: "fixture", NEXELOQ_SKIP_CHECKOUT_REFRESH: "1" };
  delete base.NEXELOQ_PUBLISHER_ROOT;
  const run = (args, extra = {}) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", env: { ...base, ...extra } });
  const worktree = execFileSync("git", ["-C", repo, "rev-parse", "--git-dir"], { encoding: "utf8" }).trim() !== execFileSync("git", ["-C", repo, "rev-parse", "--git-common-dir"], { encoding: "utf8" }).trim();
  if (worktree) {
    assert.match(run(["site", "--snapshot"]).stderr, /not-publisher/);
    assert.match(run(["publish"]).stderr, /not-publisher/);
    assert.match(run(["digest", "--no-collect", "--publish"]).stderr, /not-publisher/);
    assert.equal(existsSync(calls), false);
    assert.equal(existsSync(join(dir, "snapshots")), false);
  }
  assert.match(run(["site"], { NEXELOQ_PUBLISHER_ROOT: repo }).stderr, /site deployed: https:\/\/progress\.nexeloq\.com/);
  assert.equal(readFileSync(calls, "utf8").trim().split("\n").length, 1);
  // Handled SHA and nothing pending: the watcher only checks the ref.
  writeFileSync(join(dir, "site-last-main-sha"), sha);
  const idle = run(["watch", "--once"], { NEXELOQ_PUBLISHER_ROOT: repo });
  assert.match(idle.stderr, /site: idle/);
  assert.equal(readFileSync(calls, "utf8").trim().split("\n").length, 1);
  assert.match(run(["watch", "--once", "--no-deploy"]).stderr, /site: built/);
  assert.equal(existsSync(join(dir, "site-local", "data", "index.json")), true);
});

test("progress host publisher pushes the newest snapshots, never throws and skips without a secret", async () => {
  const { progressHostPublisher } = await import("./progress-publisher.mjs");
  const calls = [];
  const run = (_node, args, opts) => { calls.push({ args, secret: opts.env.PROGRESS_PUBLISH_SECRET }); };
  assert.equal(progressHostPublisher({ env: {}, read: () => { throw new Error("none"); }, run })("/site"), "no-secret");
  assert.equal(calls.length, 0);
  const push = progressHostPublisher({ env: {}, read: () => "s3cret\n", run });
  assert.equal(push("/site", 2), "host-published");
  assert.deepEqual(calls[0].args.slice(1), ["/site", "https://progress.nexeloq.com", "2"]);
  assert.equal(calls[0].secret, "s3cret");
  const failing = progressHostPublisher({ env: { PROGRESS_PUBLISH_SECRET: "x" }, run: () => { throw Object.assign(new Error("boom"), { stderr: "publish failed: HTTP 502\nstack" }); } });
  assert.equal(failing("/site"), "host-failed: publish failed: HTTP 502");
});

test("refreshCheckout fast-forwards a clean checkout, and reports a dirty or unreachable one", (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "nexeloq-refresh-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const id = ["-c", "user.email=t@t", "-c", "user.name=t"];
  const git = (cwd, ...a) => execFileSync("git", ["-C", cwd, ...id, ...a], { stdio: "pipe", encoding: "utf8" }).trim();
  execFileSync("git", ["init", "-q", "--bare", join(dir, "origin.git")]);
  execFileSync("git", ["-C", join(dir, "origin.git"), "symbolic-ref", "HEAD", "refs/heads/main"]);
  execFileSync("git", ["init", "-q", join(dir, "seed")]);
  git(join(dir, "seed"), "commit", "-q", "--allow-empty", "-m", "one");
  git(join(dir, "seed"), "branch", "-M", "main");
  git(join(dir, "seed"), "remote", "add", "origin", join(dir, "origin.git"));
  git(join(dir, "seed"), "push", "-q", "origin", "main");
  execFileSync("git", ["clone", "-q", "-b", "main", join(dir, "origin.git"), join(dir, "pub")]);
  git(join(dir, "seed"), "commit", "-q", "--allow-empty", "-m", "two");
  git(join(dir, "seed"), "push", "-q", "origin", "main");
  const newSha = git(join(dir, "seed"), "rev-parse", "HEAD");

  const pub = join(dir, "pub");
  const moved = refreshCheckout(pub);
  assert.equal(moved.ok, true);
  assert.equal(moved.moved, true);
  assert.equal(git(pub, "rev-parse", "HEAD"), newSha);
  assert.equal(refreshCheckout(pub).moved, false);

  writeFileSync(join(dir, "seed", "extra.txt"), "x");
  git(join(dir, "seed"), "add", "extra.txt");
  git(join(dir, "seed"), "commit", "-q", "-m", "three");
  git(join(dir, "seed"), "push", "-q", "origin", "main");
  const latest = git(join(dir, "seed"), "rev-parse", "HEAD");
  writeFileSync(join(pub, "local.txt"), "dirty");
  writeFileSync(join(pub, "README-tracked.txt"), "x");
  git(pub, "add", "README-tracked.txt");
  git(pub, "commit", "-q", "-m", "local");
  const dirtyBefore = git(pub, "rev-parse", "HEAD");
  const diverged = refreshCheckout(pub);
  assert.equal(diverged.ok, false);
  assert.match(diverged.reason, /update/);
  assert.equal(git(pub, "rev-parse", "HEAD"), dirtyBefore);
  assert.notEqual(dirtyBefore, latest);

  const unreachable = refreshCheckout(join(dir, "missing"));
  assert.equal(unreachable.ok, false);
  assert.match(unreachable.reason, /^fetch:/);
});

test("the launchd wrapper still starts the watcher when the checkout cannot be fetched", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "wrapper-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const checkout = join(dir, "checkout");
  execFileSync("git", ["init", "-q", "-b", "main", checkout]);
  execFileSync("git", ["-C", checkout, "remote", "add", "origin", join(dir, "missing.git")]);
  const stub = join(dir, "node-stub");
  writeFileSync(stub, "#!/bin/sh\necho started\n", { mode: 0o755 });
  const wrapper = fileURLToPath(new URL("./progress-publisher-main.sh", import.meta.url));
  const res = spawnSync("sh", [wrapper, checkout, stub], { encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, "started\n");
});

test("after a successful publish only the newest snapshot and index.json stay", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "keep-newest-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const snaps = join(dir, "snapshots");
  const data = join(dir, "data");
  mkdirSync(snaps); mkdirSync(data);
  for (const f of ["2026-12-25T04-00-00.000Z.json", "2026-12-25T05-00-00.000Z.json"]) writeFileSync(join(snaps, f), "{}");
  for (const f of ["2026-12-25T04-00-00.000Z.json", "2026-12-25T05-00-00.000Z.json", "index.json"]) writeFileSync(join(data, f), "{}");
  assert.equal(keepNewestSnapshot(snaps, data), "2026-12-25T05-00-00.000Z.json");
  assert.deepEqual(readdirSync(snaps), ["2026-12-25T05-00-00.000Z.json"]);
  assert.deepEqual(readdirSync(data).sort(), ["2026-12-25T05-00-00.000Z.json", "index.json"]);
});

test("failed deploy, then retry with the same signature and a new timestamp: the pending snapshot that was published stays", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "retry-keep-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const snaps = join(dir, "snapshots");
  const data = join(dir, "data");
  mkdirSync(snaps); mkdirSync(data);
  // The failed attempt stored its snapshot; the retry keeps it (same signature) and does not save a new one.
  const pending = "2026-12-25T04-00-00.000Z.json";
  writeFileSync(join(snaps, pending), "{}");
  // Site data built from the store at publish time, then the retry succeeds.
  writeFileSync(join(data, pending), "{}");
  writeFileSync(join(data, "index.json"), JSON.stringify([{ file: pending }]));
  assert.equal(keepNewestSnapshot(snaps, data), pending);
  assert.deepEqual(readdirSync(snaps), [pending]);
  const index = JSON.parse(readFileSync(join(data, "index.json"), "utf8"));
  for (const row of index) assert.equal(existsSync(join(data, row.file)), true);
});

test("deploy-failed then a successful retry through the CLI leaves one snapshot and a consistent index", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "retry-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const calls = join(dir, "host-calls");
  const failFlag = join(dir, "fail-once");
  const fakeHost = join(dir, "fake-host.mjs");
  writeFileSync(failFlag, "");
  writeFileSync(fakeHost, `import { appendFileSync, existsSync, unlinkSync } from "node:fs";
if (existsSync(${JSON.stringify(failFlag)})) { unlinkSync(${JSON.stringify(failFlag)}); process.exit(1); }
appendFileSync(${JSON.stringify(calls)}, "published\\n");`);
  const sha = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const env = { ...process.env, HOME: dir, NEXELOQ_AGENT_STATE: dir, NEXELOQ_TASKS_REF: sha, PATH: `${dir}:${process.env.PATH}`, PROGRESS_PUBLISH_SCRIPT: fakeHost, PROGRESS_PUBLISH_SECRET: "fixture", NEXELOQ_SKIP_CHECKOUT_REFRESH: "1", NEXELOQ_PUBLISHER_ROOT: repo };
  const run = () => spawnSync(process.execPath, [cli, "site"], { encoding: "utf8", env });
  const first = run();
  assert.match(first.stderr, /progress host: host-failed/);
  const pub1 = JSON.parse(readFileSync(join(dir, "site-publication.json"), "utf8"));
  assert.equal(pub1.pending?.reason, "deploy-failed");
  // The retry is paced by the last attempt; move that attempt back past the 15-minute gap.
  const old = new Date(Date.now() - 60 * 60_000);
  utimesSync(join(dir, "site-last-attempt"), old, old);
  const second = run();
  assert.match(second.stderr, /progress host: host-published/);
  assert.equal(readFileSync(calls, "utf8").trim().split("\n").length, 1);
  const pub2 = JSON.parse(readFileSync(join(dir, "site-publication.json"), "utf8"));
  assert.equal(pub2.pending, undefined);
  const snaps = readdirSync(join(dir, "snapshots")).filter((f) => f.endsWith(".json"));
  assert.equal(snaps.length, 1);
  const data = join(dir, "site", "data");
  const index = JSON.parse(readFileSync(join(data, "index.json"), "utf8"));
  assert.ok(index.length >= 1);
  for (const row of index) assert.equal(existsSync(join(data, row.file)), true, row.file);
});
