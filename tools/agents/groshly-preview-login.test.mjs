import assert from "node:assert/strict";
import { readFileSync, statSync, existsSync } from "node:fs";
import test from "node:test";
import { createPreviewBridge } from "./groshly-test-login.mjs";

test("the preview bridge accepts one trusted Groshly challenge and cleans up the command", async () => {
  const sent = [];
  const bridge = await createPreviewBridge({
    send: async (challenge, state) => { sent.push(challenge); state.messageId = "test-message"; },
    cleanup: async (state) => { sent.push(state.messageId); },
  });
  try {
    const url = `http://127.0.0.1:${bridge.port}/`;
    assert.equal(statSync(bridge.tokenFile).mode & 0o777, 0o600);
    const key = readFileSync(bridge.tokenFile, "utf8");
    const token = "example";
    const request = (origin, body) => fetch(url, { method: "POST", headers: { origin }, body: JSON.stringify(body) });
    assert.equal((await request("https://other.example", { token, key })).status, 403);
    assert.equal((await request("https://groshly.nexeloq.com", { token, key: "wrong" })).status, 403);
    assert.equal((await request("https://groshly.nexeloq.com", { key, token: "bad/other" })).status, 400);
    const response = await request("https://groshly.nexeloq.com", { token, key });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "ok");
    assert.equal(existsSync(bridge.tokenFile), false);
    assert.deepEqual(sent, [{ token: "example" }, "test-message"]);
    assert.equal((await request("https://groshly.nexeloq.com", { token, key })).status, 409);
  } finally {
    await bridge.close();
    assert.equal(existsSync(bridge.tokenFile), false);
  }
});

test("the bridge reports a cleanup failure without returning the challenge", async () => {
  const bridge = await createPreviewBridge({ send: async () => {}, cleanup: async () => { throw Error("SECRET"); } });
  try {
    const key = readFileSync(bridge.tokenFile, "utf8");
    const response = await fetch(`http://127.0.0.1:${bridge.port}/`, {
      method: "POST", headers: { origin: "https://groshly.nexeloq.com" },
      body: JSON.stringify({ key, token: "secret" }),
    });
    assert.equal(response.status, 500);
    assert.doesNotMatch(await response.text(), /SECRET|finlogin|secret/);
  } finally { await bridge.close(); }
});
