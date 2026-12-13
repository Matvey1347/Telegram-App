#!/usr/bin/env node
import { spawn } from "node:child_process";
import { closeSync, createReadStream, mkdtempSync, openSync, writeSync } from "node:fs";
import { tmpdir, constants } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error("Usage: node tools/agents/quiet.mjs <command> [args...]");
  process.exit(2);
}

const logPath = join(mkdtempSync(join(tmpdir(), "nexeloq-quiet-")), "command.log");
const log = openSync(logPath, "wx", 0o600);
const child = spawn(command, args, { stdio: ["inherit", log, log] });
let spawnFailed = false;
child.on("error", error => {
  spawnFailed = true;
  writeSync(log, error.message + "\n");
});

const signals = ["SIGINT", "SIGTERM"];
const forward = Object.fromEntries(signals.map(signal => [signal, () => child.kill(signal)]));
for (const signal of signals) process.on(signal, forward[signal]);

const exitCode = await new Promise(resolve => {
  child.once("close", (code, signal) =>
    resolve(spawnFailed ? 127 : code ?? 128 + constants.signals[signal]));
});
for (const signal of signals) process.off(signal, forward[signal]);
closeSync(log);

console.log(`${exitCode === 0 ? "Passed" : `Failed (exit ${exitCode})`}. Full log: ${logPath}`);
if (exitCode !== 0) {
  const errors = /\b(error|fail(?:ed|ure)?|exception|assertion|fatal)\b|\bTS\d{4}\b/i;
  const limit = 10;
  const opening = [];
  let printed = 0;
  const stream = createReadStream(logPath);
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    if (opening.length < limit) opening.push(line.slice(0, 500));
    if (errors.test(line)) {
      console.log(line.slice(0, 500));
      if (++printed === limit) break;
    }
  }
  stream.destroy();
  if (!printed) for (const line of opening) console.log(line);
}
process.exitCode = exitCode;
