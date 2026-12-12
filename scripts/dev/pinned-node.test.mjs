import assert from "node:assert/strict";
import test from "node:test";
import { pickInstalled, pinnedVersion, resolveNode } from "./pinned-node.mjs";

const installed = ["v20.19.0", "v20.9.1", "v22.22.2", "v24.18.0", "system"];
const base = {
  pinnedMajor: 20,
  execPath: "/cur/node",
  nvmDir: "/nvm",
  exists: () => true,
};

test("parses the pinned major from .nvmrc", () => {
  assert.equal(pinnedVersion("20.19.0\n").major, 20);
  assert.equal(pinnedVersion("v22\n").major, 22);
});

test("keeps the current node when its major matches", () => {
  const r = resolveNode({ ...base, currentVersion: "20.19.0", list: () => [] });
  assert.deepEqual(r, { node: "/cur/node" });
});

// Regression #84: Node 24 segfaults jest --runInBand; it must be swapped for the pinned major.
test("switches an unsupported node (24) to the highest installed pinned major", () => {
  const r = resolveNode({
    ...base,
    currentVersion: "24.18.0",
    list: () => installed,
  });
  assert.deepEqual(r, { node: "/nvm/versions/node/v20.19.0/bin/node" });
});

test("fails with an actionable message when the pinned major is not installed", () => {
  const r = resolveNode({
    ...base,
    currentVersion: "24.18.0",
    list: () => ["v24.18.0"],
  });
  assert.match(r.error, /nvm install 20/);
});

test("ignores non-version directories when picking", () => {
  assert.equal(
    pickInstalled(["system", "v20.9.1", "v20.19.0"], 20),
    "v20.19.0",
  );
  assert.equal(pickInstalled(["v22.1.0"], 20), null);
});
