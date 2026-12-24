import assert from "node:assert/strict";
import { test } from "node:test";
import { costPerMillion, decide, estimateTokens, readCap, savingPct } from "./token-tools.mjs";

test("estimateTokens counts ~4 chars per token and rounds up", () => {
  assert.equal(estimateTokens(""), 0);
  assert.equal(estimateTokens("abcde"), 2);
});

test("savingPct is the share removed, 0 for empty baseline", () => {
  assert.equal(savingPct(1000, 250), 75);
  assert.equal(savingPct(0, 0), 0);
  assert.equal(savingPct(100, 150), 0); // never negative: a bigger result saves nothing
});

test("costPerMillion normalises dollars by tokens", () => {
  assert.equal(costPerMillion({ usd: 0.04, tokens: 2_000_000 }), 0.02);
  assert.equal(costPerMillion({ usd: 1, tokens: 0 }), null);
});

test("readCap cuts a file to the first N lines and reports both sizes", () => {
  const text = Array.from({ length: 10 }, (_, i) => `line ${i}`).join("\n");
  const r = readCap(text, 3);
  assert.equal(r.fullTokens, estimateTokens(text));
  assert.equal(r.cappedTokens, estimateTokens("line 0\nline 1\nline 2"));
  assert.ok(r.savingPct > 0);
});

test("decide adopts measured wins with low risk, rejects small or risky ones", () => {
  assert.equal(decide({ savingPct: 60, risk: "low" }).decision, "adopt");
  assert.equal(decide({ savingPct: 5, risk: "low" }).decision, "reject");
  assert.equal(decide({ savingPct: 60, risk: "high" }).decision, "reject");
  // not measurable yet: only a low-risk, near-free tool may be adopted on a trial basis
  assert.equal(decide({ savingPct: null, risk: "low", free: true }).decision, "adopt-trial");
  assert.equal(decide({ savingPct: null, risk: "medium" }).decision, "reject");
});
