import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { previewServicePlist, startPreviewService, stopPreviewService, usesPreviewService } from "./dev-ai-posting-preview-service.mjs";

/** launchctl with one service in memory; a killed service comes back with a new PID, as with KeepAlive. */
function fakeLaunchctl({ bootstrapFailures = 0 } = {}) {
  const calls = [];
  let pid = 0;
  let next = 100;
  const launchctl = (args) => {
    calls.push(args[0]);
    if (args[0] === "print") return pid ? { status: 0, stdout: `\tstate = running\n\tpid = ${pid}\n` } : { status: 113, stdout: "" };
    if (args[0] === "bootstrap" && bootstrapFailures-- > 0) return { status: 5, stdout: "", stderr: "Input/output error" };
    if (args[0] === "bootstrap" || args[0] === "kill") pid = next++;
    if (args[0] === "bootout") pid = 0;
    return { status: 0, stdout: "" };
  };
  return { launchctl, pid: () => pid, actions: () => calls.filter((name) => name !== "print") };
}

const plist = (extra = {}) => previewServicePlist({ home: "/tmp/home & co", worktree: "/tmp/home & co/worktree", env: {}, ...extra });
const inTemp = async (body) => {
  const dir = mkdtempSync(join(tmpdir(), "preview-service-"));
  try {
    await body(join(dir, "agents", "service.plist"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("only the real preview home on macOS runs as a launchd service", () => {
  const home = join("/Users/o", ".config", "nexeloq-agents", "local-preview");
  assert.equal(usesPreviewService(home, { platform: "darwin", userHome: "/Users/o" }), true);
  assert.equal(usesPreviewService("/tmp/test-home", { platform: "darwin", userHome: "/Users/o" }), false);
  assert.equal(usesPreviewService(home, { platform: "linux", userHome: "/Users/o" }), false);
});

test("the service restarts itself and carries neither the agent's thread marker nor secrets", () => {
  const text = plist({ env: { NEXELOQ_LOCAL_PREVIEW: "1", NEXELOQ_LOCAL_WEB_PORT: "3310", T3CODE_THREAD_ID: "thread", CLAUDE_CODE_SESSION_ID: "s", NEXELOQ_LOCAL_B2_APP_KEY: "secret", PATH: "/agent/bin" } });
  assert.match(text, /<key>KeepAlive<\/key><true\/>/u);
  assert.match(text, /<key>RunAtLoad<\/key><true\/>/u);
  // The refresh that restarts the stand is a child of the stand: it has to survive that restart.
  assert.match(text, /<key>AbandonProcessGroup<\/key><true\/>/u);
  assert.match(text, /<key>NEXELOQ_LOCAL_WEB_PORT<\/key><string>3310<\/string>/u);
  assert.match(text, /home &amp; co\/worktree/u);
  assert.doesNotMatch(text, /T3CODE|CLAUDE|B2_|secret|\/agent\/bin/u);
});

test("the plist is valid for macOS", { skip: process.platform !== "darwin" }, () => {
  const result = spawnSync("plutil", ["-lint", "-"], { input: plist(), encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout);
});

test("the first start installs the service, a busy launchd is asked again", () => inTemp(async (file) => {
  const fake = fakeLaunchctl({ bootstrapFailures: 2 });
  await startPreviewService(plist(), { launchctl: fake.launchctl, file, pollMs: 1 });
  assert.equal(readFileSync(file, "utf8"), plist());
  assert.deepEqual(fake.actions(), ["bootstrap", "bootstrap", "bootstrap"]);
}));

test("a restart keeps the service loaded, so an interrupted restart still brings the stand back", () => inTemp(async (file) => {
  const fake = fakeLaunchctl();
  await startPreviewService(plist(), { launchctl: fake.launchctl, file, pollMs: 1 });
  const before = fake.pid();
  await startPreviewService(plist(), { launchctl: fake.launchctl, file, pollMs: 1 });
  assert.notEqual(fake.pid(), before);
  assert.deepEqual(fake.actions(), ["bootstrap", "kill", "kickstart"]);
}));

test("changed settings reload the service", () => inTemp(async (file) => {
  const fake = fakeLaunchctl();
  await startPreviewService(plist(), { launchctl: fake.launchctl, file, pollMs: 1 });
  const changed = plist({ env: { NEXELOQ_LOCAL_SYNC_HOURS: "0" } });
  await startPreviewService(changed, { launchctl: fake.launchctl, file, pollMs: 1 });
  assert.equal(readFileSync(file, "utf8"), changed);
  assert.deepEqual(fake.actions(), ["bootstrap", "bootout", "bootstrap"]);
}));

test("a stop unloads the service, otherwise launchd would start the stand again", () => inTemp(async (file) => {
  const fake = fakeLaunchctl();
  assert.equal(await stopPreviewService({ launchctl: fake.launchctl, pollMs: 1 }), false);
  await startPreviewService(plist(), { launchctl: fake.launchctl, file, pollMs: 1 });
  assert.equal(await stopPreviewService({ launchctl: fake.launchctl, pollMs: 1 }), true);
  assert.equal(fake.pid(), 0);
}));

test("a service launchd refuses is reported", () => inTemp(async (file) => {
  const fake = fakeLaunchctl({ bootstrapFailures: 100 });
  await assert.rejects(startPreviewService(plist(), { launchctl: fake.launchctl, file, pollMs: 1 }), /Input\/output error/u);
  assert.ok(existsSync(file));
  writeFileSync(file, "");
}));
