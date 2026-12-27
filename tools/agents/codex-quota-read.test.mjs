import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { PassThrough, Writable } from "node:stream";
import { test } from "node:test";
import { codexBinary, profileFingerprint, readCodexQuota } from "./codex-quota-read.mjs";

const profile = { driver: "codex", enabled: true };
const email = "fixture@example.test";
const accountId = "fixture-account";
const binding = { codexHome: "/fixture", profileFingerprint: profileFingerprint(profile),
  emailSha256: createHash("sha256").update(email).digest("hex") };

function fakeServer(responses, methods) {
  return () => {
    const server = new EventEmitter();
    server.stdout = new PassThrough();
    server.kill = () => server.stdout.end();
    server.stdin = new Writable({
      write(line, _, done) {
        const { method, id } = JSON.parse(line);
        methods.push(method);
        if (id) setImmediate(() => server.stdout.write(JSON.stringify({ id, ...responses[id] }) + "\n"));
        done();
      },
    });
    return server;
  };
}

test("app-server reads only the confirmed profile and returns sanitized windows", async () => {
  const methods = [];
  const responses = {
    1: { result: {} },
    2: { result: { account: { type: "chatgpt", email } } },
    3: { result: { accountId, rateLimits: { planType: "plus", primary: {
      usedPercent: 17, windowDurationMins: 300, resetsAt: 1797249600,
    }, credits: { balance: "20" } } } },
  };
  const read = (input = {}) => readCodexQuota({ profile, binding, accountId, ...input }, { start: fakeServer(responses, methods), isDirectory: () => true });
  const result = await read();
  assert.deepEqual(result.limit.primary, responses[3].result.rateLimits.primary);
  assert.ok(result.observedAt);
  assert.doesNotMatch(JSON.stringify(result), /fixture|credits/);
  assert.deepEqual(methods, ["initialize", "initialized", "account/read", "account/rateLimits/read"]);
  methods.length = 0;
  assert.equal((await read({ binding: { ...binding, profileFingerprint: "wrong" } })).error, "binding_unverified");
  assert.deepEqual(methods, []);
  responses[2].result.account.email = "different@example.test";
  assert.equal((await read()).error, "account_unverified");
  assert.equal(methods.includes("account/rateLimits/read"), false);
  responses[2].result.account.email = email;
  responses[3].result.accountId = "different-account";
  assert.equal((await read()).error, "account_unverified");
  responses[3] = { error: { message: "private details" } };
  const failed = await read();
  assert.equal(failed.error, "provider_error");
  assert.doesNotMatch(JSON.stringify(failed), /private details/);
});

test("codex is found when a LaunchAgent's PATH does not hold it", () => {
  const present = (...files) => (file) => files.includes(file);
  const env = { HOME: "/home/a", PATH: "/usr/bin:/bin" };
  assert.equal(codexBinary(env, present("/home/a/.local/bin/codex")), "/home/a/.local/bin/codex");
  assert.equal(codexBinary({ ...env, PATH: "/x:/usr/bin" }, present("/x/codex", "/home/a/.local/bin/codex")), "/x/codex");
  assert.equal(codexBinary({ ...env, NEXELOQ_CODEX_BIN: "/y/codex" }, present()), "/y/codex");
  assert.equal(codexBinary(env, present()), "codex");
});
