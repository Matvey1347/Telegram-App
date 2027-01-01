import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import test from "node:test";
import { syncStateDirectory } from "./dev-ai-posting-config.mjs";
import { conflictLines } from "./dev-ai-posting-preview-steps.mjs";
import {
  classifyChanges,
  ensureClean,
  fetchTarget,
  mergeRef,
  parseTarget,
  readState,
  refreshPreview,
  withLock,
  writeState,
} from "./dev-ai-posting-preview-git.mjs";

const run = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();

/** origin (bare) + `agent` clone + `preview` clone on branch local-preview. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "preview-git-"));
  const origin = join(root, "origin.git");
  run(root, "init", "--bare", "-b", "main", origin);
  const agent = join(root, "agent");
  run(root, "clone", origin, agent);
  writeFileSync(join(agent, "a.txt"), "one\n");
  writeFileSync(join(agent, "b.txt"), "base\n");
  run(agent, "add", "."); run(agent, "commit", "-m", "base"); run(agent, "push", "origin", "HEAD:main");
  const preview = join(root, "preview");
  run(root, "clone", origin, preview);
  run(preview, "checkout", "-b", "local-preview");
  const branch = (name, file, text) => {
    run(agent, "checkout", "-B", name, "origin/main");
    writeFileSync(join(agent, file), text);
    run(agent, "commit", "-am", name); run(agent, "push", "-f", "origin", name);
  };
  return { origin, agent, preview, branch };
}

test("targets: PR number, URL and branch names, never options or main", () => {
  assert.deepEqual(parseTarget("548"), { kind: "pr", number: 548 });
  assert.deepEqual(parseTarget("#548"), { kind: "pr", number: 548 });
  assert.deepEqual(parseTarget("https://github.com/o/r/pull/548/files"), { kind: "pr", number: 548 });
  assert.deepEqual(parseTarget("task-167-remove-mass-publications-button"), { kind: "branch", name: "task-167-remove-mass-publications-button" });
  for (const bad of ["--force", "a b", "x..y", "main", "local-preview", ""]) assert.throws(() => parseTarget(bad), bad || "empty");
});

test("only dependency, schema and shared contract changes need more than hot reload", () => {
  assert.deepEqual(classifyChanges(["apps/web/src/x.tsx", "packages/shared/AGENTS.md"]), { install: false, prisma: false, shared: false });
  assert.deepEqual(classifyChanges(["pnpm-lock.yaml", "apps/api/prisma/migrations/1/migration.sql"]), { install: true, prisma: true, shared: false });
  assert.deepEqual(classifyChanges(["packages/shared/src/index.ts"]), { install: false, prisma: false, shared: true });
});

test("a clean merge lands in the preview, a repeat is up to date", () => {
  const { preview, branch } = fixture();
  branch("feat-a", "a.txt", "changed\n");
  const ref = fetchTarget(preview, { kind: "branch", name: "feat-a" });
  assert.equal(ref, "refs/remotes/origin/feat-a");
  const merged = mergeRef(preview, ref, "feat-a");
  assert.deepEqual([merged.status, merged.files], ["merged", ["a.txt"]]);
  assert.equal(readFileSync(join(preview, "a.txt"), "utf8"), "changed\n");
  assert.equal(mergeRef(preview, ref, "feat-a").status, "up-to-date");
});

test("a conflict is rolled back completely and names the files", () => {
  const { preview, branch } = fixture();
  branch("feat-a", "a.txt", "from a\n");
  branch("feat-b", "a.txt", "from b\n");
  assert.equal(mergeRef(preview, fetchTarget(preview, { kind: "branch", name: "feat-a" }), "a").status, "merged");
  const head = run(preview, "rev-parse", "HEAD");
  const result = mergeRef(preview, fetchTarget(preview, { kind: "branch", name: "feat-b" }), "b");
  assert.deepEqual([result.status, result.conflicts], ["conflict", ["a.txt"]]);
  assert.equal(run(preview, "rev-parse", "HEAD"), head);
  assert.equal(run(preview, "status", "--porcelain"), "");
  assert.equal(readFileSync(join(preview, "a.txt"), "utf8"), "from a\n");
});

test("unpushed commits of a local branch win over its older pushed tip; unknown branches are null", () => {
  const { preview, branch } = fixture();
  branch("feat-a", "a.txt", "pushed\n");
  run(preview, "fetch", "origin");
  run(preview, "branch", "feat-a", "origin/feat-a");
  run(preview, "checkout", "feat-a");
  writeFileSync(join(preview, "b.txt"), "local only\n");
  run(preview, "commit", "-am", "unpushed");
  run(preview, "checkout", "local-preview");
  assert.equal(fetchTarget(preview, { kind: "branch", name: "feat-a" }), "refs/heads/feat-a");
  assert.equal(fetchTarget(preview, { kind: "branch", name: "nope" }), null);
});

test("refresh follows main and tracked branches, drops deleted ones", () => {
  const { agent, preview, branch } = fixture();
  branch("feat-a", "a.txt", "from a\n");
  branch("feat-gone", "b.txt", "gone\n");
  const state = { refs: [{ kind: "branch", name: "feat-a" }, { kind: "branch", name: "feat-gone" }] };
  for (const target of state.refs) mergeRef(preview, fetchTarget(preview, target), target.name);
  // main moves on, feat-gone is deleted after its merge, feat-a gets a new commit.
  run(agent, "checkout", "-B", "work", "origin/main");
  writeFileSync(join(agent, "c.txt"), "main change\n");
  run(agent, "add", "."); run(agent, "commit", "-m", "main"); run(agent, "push", "origin", "HEAD:main");
  run(agent, "push", "origin", "--delete", "feat-gone");
  run(agent, "checkout", "feat-a"); writeFileSync(join(agent, "a.txt"), "from a v2\n"); run(agent, "commit", "-am", "v2"); run(agent, "push", "origin", "feat-a");
  const result = refreshPreview(preview, state);
  assert.deepEqual(result.state.refs, [{ kind: "branch", name: "feat-a" }]);
  assert.match(result.notes.join("\n"), /feat-gone: ветки больше нет/u);
  assert.equal(readFileSync(join(preview, "c.txt"), "utf8"), "main change\n");
  assert.equal(readFileSync(join(preview, "a.txt"), "utf8"), "from a v2\n");
});

test("a dirty preview worktree is refused and the lock serializes commands", async () => {
  const { preview } = fixture();
  writeFileSync(join(preview, "a.txt"), "edited\n");
  assert.throws(() => ensureClean(preview), /незакоммиченные/u);
  const dir = mkdtempSync(join(tmpdir(), "preview-lock-"));
  const lock = join(dir, ".lock");
  const order = [];
  await Promise.all([
    withLock(lock, async () => { order.push("a1"); await new Promise((r) => setTimeout(r, 700)); order.push("a2"); }),
    withLock(lock, async () => { order.push("b1"); }),
  ]);
  assert.equal(order.indexOf("a2") < order.indexOf("b1") || order.indexOf("b1") < order.indexOf("a1"), true);
  mkdirSync(join(dir, "x"));
});

test("a squash-merged branch that main changed afterwards no longer blocks main: the preview is rebuilt", () => {
  const { agent, preview, branch } = fixture();
  branch("feat-a", "a.txt", "v1\n");
  const state = { refs: [{ kind: "branch", name: "feat-a" }] };
  mergeRef(preview, fetchTarget(preview, state.refs[0]), "feat-a");
  // Squash merge (no ancestry), a later main change to the same line, and the branch is deleted.
  run(agent, "checkout", "-B", "work", "origin/main");
  writeFileSync(join(agent, "a.txt"), "v1\n"); run(agent, "commit", "-am", "squash"); 
  writeFileSync(join(agent, "a.txt"), "v2\n"); run(agent, "commit", "-am", "later"); run(agent, "push", "origin", "HEAD:main");
  run(agent, "push", "origin", "--delete", "feat-a");
  const result = refreshPreview(preview, state);
  assert.deepEqual(result.state.refs, []);
  assert.match(result.notes.join("\n"), /пересобрано/u);
  assert.equal(readFileSync(join(preview, "a.txt"), "utf8"), "v2\n");
  assert.equal(run(preview, "rev-parse", "HEAD"), run(preview, "rev-parse", "origin/main"));
});

test("an unreachable origin is an error, not a deleted branch", () => {
  const { preview, branch } = fixture();
  branch("feat-a", "a.txt", "v1\n");
  run(preview, "remote", "set-url", "origin", join(tmpdir(), "no-such-origin.git"));
  assert.throws(() => fetchTarget(preview, { kind: "branch", name: "feat-a" }), /недоступен/u);
  assert.throws(() => fetchTarget(preview, { kind: "pr", number: 7 }), /недоступен/u);
});

test("sync state follows the preview worktree, elsewhere it stays in the working directory", () => {
  const home = mkdtempSync(join(tmpdir(), "preview-home-"));
  mkdirSync(join(home, "worktree"));
  const environment = { NEXELOQ_LOCAL_PREVIEW_HOME: home };
  assert.equal(syncStateDirectory(join(home, "worktree"), environment), home);
  assert.equal(syncStateDirectory(tmpdir(), environment), ".");
  assert.equal(syncStateDirectory(tmpdir(), { ...environment, NEXELOQ_LOCAL_STATE_DIR: "/x" }), "/x");
});

/** Commits `text` to `file` on main and pushes it. */
function pushMain(agent, file, text, message = "main") {
  run(agent, "fetch", "origin"); run(agent, "checkout", "-B", "work", "origin/main");
  writeFileSync(join(agent, file), text);
  run(agent, "add", "."); run(agent, "commit", "-m", message); run(agent, "push", "origin", "HEAD:main");
}

test("a conflicting branch stays tracked with a marker, is retried and returns by itself", () => {
  const { agent, preview, branch } = fixture();
  branch("feat-a", "a.txt", "from a\n");
  pushMain(agent, "a.txt", "from main\n");
  const target = { kind: "branch", name: "feat-a" };
  const first = refreshPreview(preview, { refs: [target] }, { now: new Date("2026-12-24T10:00:00Z") });
  const marked = { ...target, conflict: { files: ["a.txt"], since: "2026-12-24T10:00:00.000Z", onStand: true } };
  assert.deepEqual(first.state.refs, [marked]);
  assert.match(first.notes.join("\n"), /feat-a: конфликт \(a\.txt\)/u);
  // Still conflicting later: the time of the first conflict is kept and the log is not repeated.
  const second = refreshPreview(preview, first.state, { now: new Date("2026-12-24T11:00:00Z") });
  assert.deepEqual([second.state.refs, second.notes, second.files], [[marked], [], []]);
  // The agent merges main into the branch and resolves the conflict.
  run(agent, "checkout", "feat-a"); run(agent, "merge", "-X", "ours", "--no-edit", "origin/main"); run(agent, "push", "origin", "feat-a");
  const third = refreshPreview(preview, second.state);
  assert.deepEqual(third.state.refs, [target]);
  assert.match(third.notes.join("\n"), /снова в превью/u);
  assert.equal(readFileSync(join(preview, "a.txt"), "utf8"), "from a\n");
});

test("a rewritten branch does not conflict forever with its own old version in the preview", () => {
  const { agent, preview, branch } = fixture();
  branch("feat-a", "a.txt", "v1\n");
  const target = { kind: "branch", name: "feat-a" };
  mergeRef(preview, fetchTarget(preview, target), "feat-a");
  run(agent, "checkout", "feat-a"); writeFileSync(join(agent, "a.txt"), "v2\n");
  run(agent, "commit", "-a", "--amend", "-m", "v2"); run(agent, "push", "-f", "origin", "feat-a");
  const result = refreshPreview(preview, { refs: [target] });
  assert.deepEqual(result.state.refs, [target]);
  assert.equal(readFileSync(join(preview, "a.txt"), "utf8"), "v2\n");
});

test("a conflicting branch or PR leaves the list only when it is gone or already in main", () => {
  const { agent, preview, branch } = fixture();
  const conflict = { files: ["a.txt"], since: "2026-12-24T10:00:00.000Z" };
  const names = ["merged", "squashed", "gone", "open"];
  for (const name of names) branch(name, name === "squashed" ? "b.txt" : "a.txt", `${name}\n`);
  run(agent, "push", "origin", "merged:refs/pull/7/head", "open:refs/pull/8/head");
  run(agent, "push", "origin", "merged:main");
  pushMain(agent, "b.txt", "squashed\n", "squash");
  // PR 9 is squash-merged; later main changes make its never-deleted head conflict.
  branch("pr-9", "a.txt", "nine\n"); run(agent, "push", "origin", "pr-9:refs/pull/9/head");
  pushMain(agent, "a.txt", "nine\n", "Nine (#9)"); pushMain(agent, "a.txt", "later\n");
  run(agent, "push", "origin", "--delete", "gone");
  const refs = [...names.map((name) => ({ kind: "branch", name, conflict })), ...[7, 8, 9].map((number) => ({ kind: "pr", number, conflict }))];
  const result = refreshPreview(preview, { refs });
  assert.deepEqual(result.state.refs, [{ kind: "branch", name: "open", conflict }, { kind: "pr", number: 8, conflict }]);
  assert.match(result.notes.join("\n"), /gone: ветки больше нет/u);
  assert.match(result.notes.join("\n"), /PR #9: уже в main/u);
});

/** Two branches on the stand; main then changes the line of feat-a, so nothing can be rebuilt with it. */
function heldFixture() {
  const context = fixture();
  const { agent, preview, branch } = context;
  branch("feat-a", "a.txt", "from a\n");
  branch("feat-b", "b.txt", "from b\n");
  const state = { refs: [{ kind: "branch", name: "feat-a" }, { kind: "branch", name: "feat-b" }] };
  for (const target of state.refs) mergeRef(preview, fetchTarget(preview, target), target.name);
  pushMain(agent, "a.txt", "from main\n");
  return { ...context, state, head: run(preview, "rev-parse", "HEAD") };
}
const reflog = (cwd) => run(cwd, "reflog", "--format=%H", "HEAD").split("\n").length;

test("main wins over a conflicting branch, which returns after reconciliation; other branches remain", () => {
  const { agent, preview, state } = heldFixture();
  const held = { since: "2026-12-25T10:00:00Z", blocked: [{ label: "feat-a", with: ["origin/main"], files: ["a.txt"] }] };
  const first = refreshPreview(preview, { ...state, held }, { now: new Date("2026-12-25T11:44:00Z") });
  assert.deepEqual(["a.txt", "b.txt"].map((name) => readFileSync(join(preview, name), "utf8")), ["from main\n", "from b\n"]);
  assert.equal(first.state.held, undefined);
  assert.deepEqual(first.state.refs[0].conflict.files, ["a.txt"]);
  assert.equal(first.state.refs[0].conflict.onStand, undefined);
  assert.match(conflictLines(first.state).join("\n"), /feat-a.*a\.txt/u);
  const second = refreshPreview(preview, first.state);
  assert.equal(second.state.refs[0].conflict.since, first.state.refs[0].conflict.since);
  run(agent, "checkout", "feat-a"); run(agent, "merge", "-X", "ours", "--no-edit", "origin/main"); run(agent, "push", "origin", "feat-a");
  const third = refreshPreview(preview, second.state);
  assert.deepEqual(third.state, state);
  assert.deepEqual(["a.txt", "b.txt"].map((name) => readFileSync(join(preview, name), "utf8")), ["from a\n", "from b\n"]);
});

test("main advances on fetch failure while the cached branch is retried and preserved", () => {
  const { preview, state, head } = heldFixture();
  // Only origin/main answers from now on: feat-a would conflict, feat-b is unreachable.
  const hook = join(mkdtempSync(join(tmpdir(), "preview-bin-")), "git");
  const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  writeFileSync(hook, `#!/bin/sh\ncase "$*" in *refs/heads/feat-b*) exit 128;; esac\nexec ${realGit} "$@"\n`, { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${dirname(hook)}${delimiter}${path}`;
  let result, repeated;
  try {
    result = refreshPreview(preview, state);
    repeated = refreshPreview(preview, result.state);
  } finally { process.env.PATH = path; }
  assert.equal(repeated.state.refs[1].conflict.unavailable, true);
  assert.notEqual(run(preview, "rev-parse", "HEAD"), head);
  assert.equal(readFileSync(join(preview, "a.txt"), "utf8"), "from main\n");
  assert.equal(readFileSync(join(preview, "b.txt"), "utf8"), "from b\n");
  assert.equal(result.state.refs[1].conflict.unavailable, true);
  const recovered = refreshPreview(preview, result.state);
  assert.equal(recovered.state.refs[1].conflict, undefined);
});

test("a rewritten branch whose new version conflicts with main is removed", () => {
  const { agent, preview, branch } = fixture();
  branch("feat-a", "a.txt", "v1\n");
  const target = { kind: "branch", name: "feat-a" };
  mergeRef(preview, fetchTarget(preview, target), "feat-a");
  const head = run(preview, "rev-parse", "HEAD");
  // main merges cleanly with v1, the rewritten v2 conflicts with both.
  pushMain(agent, "b.txt", "from main\n");
  run(agent, "checkout", "feat-a"); writeFileSync(join(agent, "a.txt"), "v2\n"); writeFileSync(join(agent, "b.txt"), "v2\n");
  run(agent, "commit", "-a", "--amend", "-m", "v2"); run(agent, "push", "-f", "origin", "feat-a");
  const result = refreshPreview(preview, { refs: [target] });
  assert.notEqual(run(preview, "rev-parse", "HEAD"), head);
  assert.equal(readFileSync(join(preview, "b.txt"), "utf8"), "from main\n");
  assert.deepEqual(result.state.refs[0].conflict.files, ["b.txt"]);
});

test("branches conflicting with each other do not hold main and recover after reconciliation", () => {
  const { agent, preview, branch } = fixture();
  branch("feat-a", "a.txt", "from a\n");
  branch("feat-b", "b.txt", "from b\n");
  branch("feat-old", "a.txt", "from a\n");
  const refs = ["feat-old", "feat-a", "feat-b"].map((name) => ({ kind: "branch", name }));
  for (const target of refs) mergeRef(preview, fetchTarget(preview, target), target.name);
  const head = run(preview, "rev-parse", "HEAD");
  // feat-old is squashed into main and changed there (main conflicts with the stand); feat-a is reworked on that main, and so is feat-b.
  pushMain(agent, "a.txt", "from a\n"); pushMain(agent, "a.txt", "later\n");
  run(agent, "push", "origin", "--delete", "feat-old");
  branch("feat-a", "b.txt", "a says\n"); branch("feat-b", "b.txt", "b says\n");
  const result = refreshPreview(preview, { refs });
  assert.notEqual(run(preview, "rev-parse", "HEAD"), head);
  assert.equal(readFileSync(join(preview, "a.txt"), "utf8"), "later\n");
  assert.deepEqual(result.state.refs[1].conflict.files, ["b.txt"]);
  const repeated = refreshPreview(preview, result.state);
  assert.deepEqual(repeated.state.refs[1].conflict.files, ["b.txt"]);
  branch("feat-b", "b.txt", "a says\n");
  const recovered = refreshPreview(preview, repeated.state);
  assert.equal(recovered.state.refs[1].conflict, undefined);
  assert.deepEqual(result.state.refs.map((target) => target.name), ["feat-a", "feat-b"], "a branch that is gone is not a loss");
});

test("uncommitted edits in the preview worktree survive a refresh", () => {
  const { agent, preview, branch } = fixture();
  branch("feat-a", "a.txt", "from a\n");
  const state = { refs: [{ kind: "branch", name: "feat-a" }] };
  writeFileSync(join(preview, "b.txt"), "edited by hand\n");
  refreshPreview(preview, state);
  assert.deepEqual(["a.txt", "b.txt"].map((name) => readFileSync(join(preview, name), "utf8")), ["from a\n", "edited by hand\n"]);
  // An edit of a file the refresh has to change stops the refresh, nothing is overwritten.
  const head = run(preview, "rev-parse", "HEAD");
  pushMain(agent, "b.txt", "from main\n");
  assert.throws(() => refreshPreview(preview, state), /git reset/u);
  assert.equal(run(preview, "rev-parse", "HEAD"), head);
  assert.equal(readFileSync(join(preview, "b.txt"), "utf8"), "edited by hand\n");
});

test("a branch previously included through a stack is removed when it conflicts with main", () => {
  for (const amended of [false, true]) {
    const { agent, preview, branch } = fixture();
    branch("feat", "a.txt", "from feat\n");
    run(agent, "checkout", "-b", "stack"); writeFileSync(join(agent, "b.txt"), "stack\n");
    run(agent, "commit", "-am", "stack"); run(agent, "push", "origin", "stack");
    const refs = ["stack", "feat"].map((name) => ({ kind: "branch", name }));
    assert.deepEqual(refs.map((target) => mergeRef(preview, fetchTarget(preview, target), target.name).status), ["merged", "up-to-date"]);
    const head = run(preview, "rev-parse", "HEAD");
    run(agent, "push", "origin", "--delete", "stack");
    run(agent, "checkout", "feat"); writeFileSync(join(agent, "a.txt"), "feat v2\n");
    run(agent, "commit", "-a", "-m", "v2", ...(amended ? ["--amend"] : [])); run(agent, "push", "-f", "origin", "feat");
    pushMain(agent, "a.txt", "from main\n");
    const result = refreshPreview(preview, { refs });
    assert.notEqual(run(preview, "rev-parse", "HEAD"), head);
    assert.equal(readFileSync(join(preview, "a.txt"), "utf8"), "from main\n");
    assert.deepEqual(result.state.refs[0].conflict.files, ["a.txt"]);
  }
});

test("a previously conflicting rewritten branch is removed when main changes", () => {
  const { agent, preview, branch } = fixture();
  branch("feat", "a.txt", "v1\n");
  run(agent, "checkout", "-b", "stack"); writeFileSync(join(agent, "b.txt"), "stack\n");
  run(agent, "commit", "-am", "stack"); run(agent, "push", "origin", "stack");
  const refs = ["stack", "feat"].map((name) => ({ kind: "branch", name }));
  for (const target of refs) mergeRef(preview, fetchTarget(preview, target), target.name);
  const head = run(preview, "rev-parse", "HEAD");
  run(agent, "push", "origin", "--delete", "stack");
  branch("feat", "a.txt", "v2\n");
  const marked = refreshPreview(preview, { refs });
  assert.deepEqual(marked.state.refs.map((target) => [target.name, target.conflict?.files]), [["feat", ["a.txt"]]]);
  pushMain(agent, "a.txt", "from main\n");
  const kept = refreshPreview(preview, marked.state);
  assert.notEqual(run(preview, "rev-parse", "HEAD"), head);
  assert.equal(readFileSync(join(preview, "a.txt"), "utf8"), "from main\n");
  assert.deepEqual(kept.state.refs[0].conflict.files, ["a.txt"]);
});

test("a fetch that fails for an existing branch does not mean the branch is gone", () => {
  const { agent, preview, state, head } = heldFixture();
  run(agent, "checkout", "feat-b"); writeFileSync(join(agent, "b.txt"), "b v2\n"); run(agent, "commit", "-am", "v2"); run(agent, "push", "origin", "feat-b");
  writeFileSync(join(preview, ".git/refs/remotes/origin/feat-b.lock"), "");
  const result = refreshPreview(preview, state);
  assert.notEqual(run(preview, "rev-parse", "HEAD"), head);
  assert.deepEqual(result.state.refs.map((ref) => ref.name), ["feat-a", "feat-b"]);
  assert.equal(result.state.refs[1].conflict.unavailable, true);
  assert.equal(readFileSync(join(preview, "b.txt"), "utf8"), "from b\n");
  assert.match(result.notes.join("\n"), /feat-b: .*оставлена в списке/u);
});

test("an ignored local file is not overwritten when main starts to track its path", () => {
  for (const path of ["config.local", "local.d/[id].txt"]) {
    const { agent, preview } = fixture();
    pushMain(agent, ".gitignore", "config.local\nlocal.d\n");
    refreshPreview(preview, { refs: [] });
    const head = run(preview, "rev-parse", "HEAD");
    const mine = path.split("/")[0]; // the second case: a local file where main brings a folder
    writeFileSync(join(preview, mine), "mine\n");
    run(agent, "checkout", "-B", "work", "origin/main");
    mkdirSync(dirname(join(agent, path)), { recursive: true }); writeFileSync(join(agent, path), "main\n");
    run(agent, "add", "-f", path); run(agent, "commit", "-m", "track"); run(agent, "push", "origin", "HEAD:main");
    assert.throws(() => refreshPreview(preview, { refs: [] }), new RegExp(`${mine}`, "u"));
    assert.equal(run(preview, "rev-parse", "HEAD"), head);
    assert.equal(readFileSync(join(preview, mine), "utf8"), "mine\n");
  }
});

test("a state file written before the conflict marker still loads", () => {
  const file = join(mkdtempSync(join(tmpdir(), "preview-state-")), "state.json");
  const old = { refs: [{ kind: "branch", name: "feat-a" }, { kind: "pr", number: 5 }], pending: { install: true, restart: true } };
  writeFileSync(file, JSON.stringify(old));
  assert.deepEqual(readState(file), old);
});

test("a squash-merged branch leaves the list even when main changed the same lines afterwards; an open one stays", () => {
  const { agent, preview, branch } = fixture();
  branch("feat-squashed", "a.txt", "one\ntwo\n");
  branch("feat-open", "a.txt", "one\nopen\n");
  run(agent, "checkout", "-B", "main", "origin/main");
  run(agent, "merge", "--squash", "origin/feat-squashed"); run(agent, "commit", "-m", "Feature under another title (#7)");
  writeFileSync(join(agent, "a.txt"), "three\n"); run(agent, "commit", "-am", "later change");
  run(agent, "push", "origin", "main");
  const refs = ["feat-squashed", "feat-open"].map((name) => ({ kind: "branch", name }));
  const { state, notes } = refreshPreview(preview, { refs });
  assert.deepEqual(state.refs.map(({ name }) => name), ["feat-open"]);
  assert.match(notes.join("\n"), /feat-squashed: уже в main/u);
});
