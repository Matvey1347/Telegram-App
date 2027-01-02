import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";
import { terminateDevChildren } from "./dev-process-termination.mjs";

function waitForExit(child) {
  return new Promise((resolve) => child.once("exit", resolve));
}

test(
  "escalates when a detached dev process ignores SIGTERM",
  { skip: process.platform === "win32" },
  async () => {
    const child = spawn(
      process.execPath,
      [
        "-e",
        "process.on('SIGTERM', () => {}); process.stdout.write('ready'); setInterval(() => {}, 1000)",
      ],
      { detached: true, stdio: ["ignore", "pipe", "ignore"] },
    );
    const exited = waitForExit(child);
    await new Promise((resolve) => child.stdout.once("data", resolve));

    await terminateDevChildren([child], { graceMs: 20 });
    await exited;

    assert.equal(child.signalCode, "SIGKILL");
  },
);

test("uses the child fallback for non-detached platforms", async () => {
  const signals = [];
  await terminateDevChildren([{ kill: (signal) => signals.push(signal) }], {
    platform: "win32",
    graceMs: 0,
  });
  assert.deepEqual(signals, ["SIGTERM"]);
});

test("ends the rest of a group whose leader has already died", { skip: process.platform === "win32", timeout: 10_000 }, async () => {
  const leader = spawn(process.execPath, ["-e", `
    const member = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    process.stdout.write(String(member.pid));
    setInterval(() => {}, 1000);
  `], { detached: true, stdio: ["ignore", "pipe", "ignore"] });
  const exited = waitForExit(leader);
  const member = Number(await new Promise((resolve) => leader.stdout.once("data", resolve)));
  leader.kill("SIGKILL");
  await exited;
  process.kill(member, 0);
  await terminateDevChildren([leader], { graceMs: 500 });
  assert.throws(() => process.kill(member, 0), { code: "ESRCH" });
});
