import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./dev-ai-posting-preview.mjs", import.meta.url));

/** A preview home with an unfinished install and an abandoned lock; `git` and `pnpm` only write down that they were called. */
function fixture({ existing }) {
  const root = mkdtempSync(join(tmpdir(), "preview-refusal-"));
  const home = join(root, "home"), bin = join(root, "bin"), calls = join(root, "calls.log");
  mkdirSync(bin);
  for (const name of ["git", "pnpm", "lsof"]) writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $1" >> "${calls}"\n`, { mode: 0o755 });
  if (existing) {
    mkdirSync(join(home, "worktree", ".git"), { recursive: true });
    writeFileSync(join(home, "state.json"), JSON.stringify({ refs: [], pending: { install: true, restart: false } }));
    mkdirSync(join(home, ".lock"));
    utimesSync(join(home, ".lock"), new Date(0), new Date(0));
  }
  const run = (args, environment) => spawnSync(process.execPath, [script, "--", ...args], {
    encoding: "utf8", timeout: 30_000, env: { PATH: `${bin}:/usr/bin:/bin`, HOME: root, NEXELOQ_LOCAL_PREVIEW_HOME: home, ...environment },
  });
  const files = () => (existsSync(home) ? readdirSync(home, { recursive: true }).sort() : null);
  return { home, run, files, calls: () => (existsSync(calls) ? readFileSync(calls, "utf8") : "") };
}

test("on a server the preview refuses before it cleans, installs or writes anything", () => {
  const hosted = [{ RAILWAY_ENVIRONMENT_NAME: "production" }, { NODE_ENV: "production" }];
  const commands = [["feature"], ["--refresh"], ["--reset"], ["--start"], ["--status"]];
  for (const existing of [false, true]) for (const environment of hosted) for (const args of commands) {
    const { home, run, files, calls } = fixture({ existing });
    const before = files();
    const result = run(args, environment);
    const about = `${args} ${JSON.stringify(environment)} existing=${existing}`;
    assert.equal(result.status, 1, about);
    assert.match(result.stderr, /not a local machine/u, about);
    assert.equal(calls(), "", about);
    assert.deepEqual(files(), before, about);
    if (existing) assert.deepEqual(JSON.parse(readFileSync(join(home, "state.json"), "utf8")).pending, { install: true, restart: false }, about);
  }
});

test("on a local machine the same command does clean up and install", () => {
  const { run, files, calls } = fixture({ existing: true });
  assert.equal(run(["--status"], {}).status, 0);
  assert.match(calls(), /^git status$/mu);
  assert.match(calls(), /^pnpm install$/mu);
  assert.ok(!files().includes(".lock"));
});
