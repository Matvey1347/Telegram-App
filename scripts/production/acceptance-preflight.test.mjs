import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateAcceptancePreflight,
  isGuardEligibleTestChannel,
  runAcceptancePreflight,
} from "./acceptance-preflight.mjs";

const SHA = "b63a8d315a5cc422ca696aab3502eaa2d5344dc0";
const OTHER_SHA = "17934e889771dedec70e3ab43290e167a900d5bc";

function channel(overrides = {}) {
  return {
    id: `channel-${Math.random().toString(36).slice(2, 10)}`,
    workspaceId: "workspace-a",
    title: "Test 2",
    username: null,
    currentSubscribersCount: 5,
    hasTelegramChat: true,
    ...overrides,
  };
}

test("passes when one workspace has two distinct guard-eligible channels and the SHA matches", () => {
  const result = evaluateAcceptancePreflight({
    expectedSha: SHA,
    deployedSha: SHA,
    channels: [channel({ title: "Test" }), channel({ title: "Test 2" })],
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.checks.map((check) => [check.name, check.ok]), [["version", true], ["scope", true]]);
});

test("fails scope with the current production shape: only one eligible channel", () => {
  // Mirrors the read-only production check: "Test" has a public username, so only "Test 2" qualifies.
  const result = evaluateAcceptancePreflight({
    expectedSha: SHA,
    deployedSha: SHA,
    channels: [
      channel({ title: "Test", username: "test_channels_12345", currentSubscribersCount: 4 }),
      channel({ title: "Test 2" }),
      channel({ title: "Бізнес-патерни", currentSubscribersCount: 750 }),
    ],
  });
  assert.equal(result.ok, false);
  assert.equal(result.checks.find((check) => check.name === "version").ok, true);
  assert.equal(result.checks.find((check) => check.name === "scope").ok, false);
  assert.match(result.checks.find((check) => check.name === "scope").detail, /best has 1/u);
});

test("does not combine eligible channels across different workspaces", () => {
  const result = evaluateAcceptancePreflight({
    expectedSha: SHA,
    deployedSha: SHA,
    channels: [channel({ workspaceId: "workspace-a" }), channel({ workspaceId: "workspace-b", title: "Test 4" })],
  });
  assert.equal(result.checks.find((check) => check.name === "scope").ok, false);
});

test("counts duplicated rows for the same channel only once", () => {
  const dup = channel({ id: "same-channel" });
  const result = evaluateAcceptancePreflight({ expectedSha: SHA, deployedSha: SHA, channels: [dup, { ...dup }] });
  assert.equal(result.checks.find((check) => check.name === "scope").ok, false);
});

test("guard boundaries: 5 subscribers is eligible, 6 is not; public username and missing chat are excluded", () => {
  assert.equal(isGuardEligibleTestChannel(channel({ currentSubscribersCount: 5 })), true);
  assert.equal(isGuardEligibleTestChannel(channel({ currentSubscribersCount: 6 })), false);
  assert.equal(isGuardEligibleTestChannel(channel({ username: "public_name" })), false);
  assert.equal(isGuardEligibleTestChannel(channel({ hasTelegramChat: false })), false);
  assert.equal(isGuardEligibleTestChannel(channel({ currentSubscribersCount: null })), false);
  assert.equal(isGuardEligibleTestChannel(channel({ title: "Test3" })), false);
});

test("fails version when the deployed commit differs from the expected commit", () => {
  const result = evaluateAcceptancePreflight({
    expectedSha: SHA,
    deployedSha: OTHER_SHA,
    channels: [channel({ title: "Test" }), channel({ title: "Test 2" })],
  });
  assert.equal(result.ok, false);
  assert.equal(result.checks.find((check) => check.name === "version").ok, false);
  assert.equal(result.checks.find((check) => check.name === "scope").ok, true);
});

test("rejects abbreviated or uppercase SHAs instead of matching by prefix", () => {
  const result = evaluateAcceptancePreflight({
    expectedSha: "b63a8d31",
    deployedSha: "b63a8d31",
    channels: [],
  });
  assert.equal(result.checks.find((check) => check.name === "version").ok, false);
  const upper = evaluateAcceptancePreflight({ expectedSha: SHA.toUpperCase(), deployedSha: SHA.toUpperCase(), channels: [] });
  assert.equal(upper.checks.find((check) => check.name === "version").ok, false);
});

test("rejects malformed channel input", () => {
  assert.throws(() => evaluateAcceptancePreflight({ expectedSha: SHA, deployedSha: SHA, channels: {} }), TypeError);
  assert.throws(
    () => evaluateAcceptancePreflight({ expectedSha: SHA, deployedSha: SHA, channels: [{ title: "Test" }] }),
    TypeError,
  );
});

test("CLI exits 0 on pass, 1 on failed check, and 2 on bad arguments or input", async () => {
  const lines = [];
  const out = (line) => lines.push(line);
  const args = ["--expected-sha", SHA, "--deployed-sha", SHA, "--channels", "rows.json"];
  const pass = await runAcceptancePreflight(args, {
    readJson: async () => [channel({ title: "Test" }), channel({ title: "Test 2" })],
    out,
  });
  assert.equal(pass, 0);

  const fail = await runAcceptancePreflight(args, { readJson: async () => [channel({ title: "Test 2" })], out });
  assert.equal(fail, 1);

  const badArgs = await runAcceptancePreflight(["--expected-sha", SHA], { out });
  assert.equal(badArgs, 2);

  const badInput = await runAcceptancePreflight(args, { readJson: async () => ({}), out });
  assert.equal(badInput, 2);
});
