import assert from "node:assert/strict";
import { readFileSync, statSync, existsSync } from "node:fs";
import { request } from "node:http";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { createPreviewBridge, LoginError, publicMessage } from "./groshly-test-login.mjs";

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

test("the bridge reports a safe reason when sending fails and still cleans up", async () => {
  let reason;
  let cleaned = false;
  const bridge = await createPreviewBridge({
    send: async () => { throw new LoginError("Test CRM unavailable"); },
    cleanup: async () => { cleaned = true; },
    onFailure: (e) => { reason = publicMessage(e); },
  });
  try {
    const key = readFileSync(bridge.tokenFile, "utf8");
    const response = await fetch(`http://127.0.0.1:${bridge.port}/`, {
      method: "POST", headers: { origin: "https://groshly.nexeloq.com" }, body: JSON.stringify({ key, token: "secret" }),
    });
    assert.equal(response.status, 500);
    assert.equal(reason, "Test CRM unavailable");
    assert.equal(cleaned, true);
  } finally { await bridge.close(); }
});

test("closing the bridge waits for a disconnected request's cleanup", async () => {
  let release;
  let started;
  const startedPromise = new Promise((resolve) => { started = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  let cleaned = false;
  const bridge = await createPreviewBridge({ send: async () => { started(); await gate; }, cleanup: async () => { cleaned = true; } });
  const key = readFileSync(bridge.tokenFile, "utf8");
  const req = request({ host: "127.0.0.1", port: bridge.port, method: "POST", headers: { origin: "https://groshly.nexeloq.com" } });
  req.on("error", () => {});
  req.end(JSON.stringify({ token: "example", key }));
  await startedPromise;
  req.destroy();
  let closed = false;
  const closing = bridge.close().then(() => { closed = true; });
  let closedAgain = false;
  let closeError;
  const secondClose = bridge.close().then(() => { closedAgain = true; }, (e) => { closedAgain = true; closeError = e; });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const closedEarly = closed;
  const closedAgainEarly = closedAgain;
  release();
  await Promise.all([closing, secondClose]);
  assert.equal(closedEarly, false);
  assert.equal(closedAgainEarly, false);
  assert.equal(closeError, undefined);
  assert.equal(cleaned, true);
});

test("the documented Groshly check identifies an existing session without tab storage", async () => {
  const docs = readFileSync("docs/agents/GROSHLY_TEST_LOGIN.md", "utf8");
  const source = [...docs.matchAll(/```js\n([\s\S]*?)\n```/g)].at(-1)[1];
  const context = {
    location: { origin: "https://groshly.nexeloq.com" },
    sessionStorage: { getItem: () => null },
    performance: { getEntriesByType: () => [{ name: "https://groshly.nexeloq.com/api/finance-bots/test-bot/accounts" }] },
    URL,
    fetch: async (path) => ({ ok: path === "/api/finance-bots/test-bot/auth/session", json: async () => ({ authenticated: true, profile: { telegramUser: { username: "tgManage770" } } }) }),
  };
  assert.equal(await runInNewContext(source, context), "test admin verified");
  context.fetch = async () => ({ ok: true, json: async () => ({ authenticated: true, profile: { telegramUser: { username: "owner" } } }) });
  assert.equal(await runInNewContext(source, context), "wrong account");
  context.performance.getEntriesByType = () => [{ name: "https://groshly.nexeloq.com/api/finance-bots/one/accounts" }, { name: "https://groshly.nexeloq.com/api/finance-bots/two/accounts" }];
  assert.equal(await runInNewContext(source, context), "session check unavailable");
});

test("the documented Groshly upload sends the challenge only in the local request body", async () => {
  const docs = readFileSync("docs/agents/GROSHLY_TEST_LOGIN.md", "utf8");
  const source = [...docs.matchAll(/```js\n([\s\S]*?)\n```/g)][0][1].replace("PORT", "12345");
  const input = { files: [{ text: async () => "test-key" }], remove() {} };
  const window = {};
  let call;
  const context = {
    location: { origin: "https://groshly.nexeloq.com", pathname: "/login" }, window, URL,
    document: { querySelector: () => ({ href: "https://t.me/Groshly_bot?start=finlogin_secret" }), createElement: () => input, body: { append() {} } },
    performance: { getEntriesByType: () => [{ name: "https://groshly.nexeloq.com/api/finance-bots/test-bot/auth/session" }] },
    sessionStorage: { setItem() {} },
    fetch: async (url, options) => { call = { url, options }; return { ok: true }; },
  };
  assert.equal(runInNewContext(source, context), "ready");
  await input.onchange();
  assert.equal(window.testAdminBridge, "sent and cleaned");
  assert.equal(call.url, "http://127.0.0.1:12345/");
  assert.deepEqual(JSON.parse(call.options.body), { token: "secret", key: "test-key" });
});

test("both guides require a separate incognito preview tab", () => {
  for (const file of ["docs/agents/GROSHLY_TEST_LOGIN.md", "docs/agents/NEXELOQ_TEST_LOGIN.md"]) {
    const docs = readFileSync(file, "utf8");
    assert.match(docs, /profileId: "incognito"/);
    assert.match(docs, /reuseExistingTab: false/);
  }
});
