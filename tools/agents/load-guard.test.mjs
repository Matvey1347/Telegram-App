import assert from "node:assert/strict";
import test from "node:test";
import { LIMITS, governorPlan, heavyPids, levelOf } from "./load-guard.mjs";

test("level follows load and free memory, critical wins over busy", () => {
  assert.equal(levelOf({ load1: 4, freeMemPct: 40 }), "ok");
  assert.equal(levelOf({ load1: LIMITS.busyLoad + 1, freeMemPct: 40 }), "busy");
  assert.equal(levelOf({ load1: 4, freeMemPct: LIMITS.busyFreeMemPct - 1 }), "busy");
  assert.equal(levelOf({ load1: LIMITS.criticalLoad + 1, freeMemPct: 40 }), "critical");
  assert.equal(levelOf({ load1: 4, freeMemPct: LIMITS.criticalFreeMemPct - 1 }), "critical");
});

test("matches dev checks, never agents, apps or editors", () => {
  const node = "/Users/x/.nvm/versions/node/v24/bin/node";
  const lines = [
    `  11 node /w/apps/api/node_modules/.bin/../typescript/bin/tsc --noEmit`,
    `  12 ${node} --experimental-import-meta-resolve --require /w/node_modules/.pnpm/vitest@4/node_modules/vitest/dist/x.js`,
    `  13 node ./node_modules/.bin/../vitest/vitest.mjs run a.test.tsx`,
    `  14 ${node} --max-old-space-size=6144 /w/node_modules/.pnpm/fork-ts-checker-webpack-plugin/lib/worker.js`,
    `  15 ${node} /w/node_modules/jest/bin/jest.js --maxWorkers=2`,
    `  20 node tools/agents/delegate.mjs run --title R1 tsc vitest jest --task-file x`,
    `  21 claude --output-format stream-json --model=claude-opus-5-6 run vitest`,
    `  22 ${node} /w/node_modules/next/dist/server/lib/start-server.js`,
    `  23 /Applications/Code.app/Contents/MacOS/Electron --type=renderer`,
  ];
  assert.deepEqual(heavyPids(lines), [11, 12, 13, 14, 15]);
});

test("critical demotes new heavy processes once, ok restores them, busy keeps the state", () => {
  const demoted = new Set([1]);
  assert.deepEqual(governorPlan({ level: "critical", heavy: [1, 2], demoted }), { demote: [2], promote: [] });
  assert.deepEqual(governorPlan({ level: "busy", heavy: [1, 2], demoted }), { demote: [], promote: [] });
  assert.deepEqual(governorPlan({ level: "ok", heavy: [2], demoted }), { demote: [], promote: [1] });
});
