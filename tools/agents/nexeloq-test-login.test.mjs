import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { brief } from "./dispatch.mjs";
import { publicMessage } from "./groshly-test-login.mjs";
import {
  TRUSTED,
  assertTestAgent,
  openTestAgent,
  readSavedState,
  createPreviewLoginFile,
} from "./nexeloq-test-login.mjs";

const env = { email: "agent@x", password: "SECRET-PASSWORD" };
const me = { user: { email: "Agent@x" } };
const onlyTest = [{ id: TRUSTED.workspaceId }];
const stateWith = (msLeft) => ({
  cookies: [
    { name: "session", domain: "api.nexeloq.com", value: "SECRET", expires: (Date.now() + msLeft) / 1000 },
  ],
  origins: [],
});
const DAY = 24 * 60 * 60_000;
const tmpFile = () => join(mkdtempSync(join(tmpdir(), "nexeloq-login-")), "state.json");

/** In-memory Playwright: `api(path, context)` gives [status, body]. */
function fakeChromium(api, { landsOn = "/", appStatus = 200 } = {}) {
  const log = { calls: [], closed: 0, storage: {} };
  const newContext = async (options) => ({
    options,
    close: async () => {},
    storageState: async () => stateWith(7 * DAY),
    request: {
      fetch: async (url, init) => {
        const path = url.slice(TRUSTED.api.length);
        log.calls.push(`${init.method} ${path}`);
        const [status, body] = api(path, options);
        return { ok: () => status < 400, status: () => status, json: async () => body };
      },
    },
    newPage: async () => ({
      goto: async () => {},
      evaluate: async (_fn, id) => void (log.storage.workspace = id),
      waitForResponse: async () => {
        if (!appStatus) throw new Error("Timeout SECRET");
        return { ok: () => appStatus < 400 };
      },
      waitForTimeout: async () => {},
      url: () => `${TRUSTED.site}${landsOn}`,
    }),
  });
  const launch = async () => ({ newContext, close: async () => void (log.closed += 1) });
  return { log, launch };
}
const healthy = (path) => [200, path === "/workspaces" ? onlyTest : me];

test("only Test Agent limited to workspace Test is accepted", () => {
  assertTestAgent(me, onlyTest, env.email);
  assert.throws(() => assertTestAgent({ user: { email: "owner@x" } }, onlyTest, env.email), /not Test Agent/);
  for (const list of [[], [{ id: "business" }], [...onlyTest, { id: "business" }], null])
    assert.throws(() => assertTestAgent(me, list, env.email), /not limited to workspace Test/);
});

test("a saved session is reused only while it has hours left", () => {
  const file = tmpFile();
  assert.equal(readSavedState(file), null);
  writeFileSync(file, JSON.stringify(stateWith(DAY)));
  assert.ok(readSavedState(file));
  writeFileSync(file, JSON.stringify(stateWith(60_000)));
  assert.equal(readSavedState(file), null);
  writeFileSync(file, "broken");
  assert.equal(readSavedState(file), null);
});

test("first run signs in, selects Test and saves a private state file", async () => {
  const file = tmpFile();
  const chromium = fakeChromium(healthy);
  const { reused } = await openTestAgent({ env, file, chromium });
  assert.equal(reused, false);
  assert.deepEqual(chromium.log.calls, ["POST /auth/login", "GET /auth/me", "GET /workspaces"]);
  assert.equal(chromium.log.storage.workspace, TRUSTED.workspaceId);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(chromium.log.closed, 0);
});

test("a live session is reused without a login, a revoked one is replaced", async () => {
  const file = tmpFile();
  writeFileSync(file, JSON.stringify(stateWith(DAY)));
  const live = fakeChromium(healthy);
  assert.equal((await openTestAgent({ env, file, chromium: live })).reused, true);
  assert.ok(!live.log.calls.includes("POST /auth/login"));

  const before = readFileSync(file, "utf8");
  const revoked = fakeChromium((path, options) => (options.storageState ? [401, {}] : healthy(path)));
  assert.equal((await openTestAgent({ env, file, chromium: revoked })).reused, false);
  assert.notEqual(readFileSync(file, "utf8"), before);
});

test("failures save nothing, close the browser and never show secrets", async () => {
  const cases = [
    [fakeChromium(() => [401, { message: "SECRET-PASSWORD" }]), /POST \/auth\/login -> 401/],
    [fakeChromium((path) => (path === "/workspaces" ? [200, [{ id: "business" }]] : [200, me])), /not limited/],
    [fakeChromium(healthy, { landsOn: "/login" }), /asks to log in/],
    [fakeChromium(healthy, { appStatus: 401 }), /rejected the session/],
    [fakeChromium(healthy, { appStatus: 0 }), /did not check the session/],
  ];
  for (const [chromium, message] of cases) {
    const file = tmpFile();
    const error = await openTestAgent({ env, file, chromium }).then(() => null, (e) => e);
    assert.match(publicMessage(error), message);
    assert.doesNotMatch(publicMessage(error), /SECRET|agent@x/);
    assert.equal(existsSync(file), false);
    assert.equal(chromium.log.closed, 1);
  }
});

test("both verifier briefs name the login command", () => {
  for (const title of ["Иконки категорий в UI", "Публикация ВП по расписанию"])
    assert.match(brief("verify", { id: 5, title, body: "x" }, "abc"), /nexeloq-test-login\.mjs/);
  assert.match(readFileSync("docs/agents/MULTI_AGENT.md", "utf8").split("verify-brief:start")[1], /nexeloq-test-login\.mjs/);
});

test("preview login preparation creates a private, removable file containing only test credentials", () => {
  const dir = mkdtempSync(join(tmpdir(), "nexeloq-preview-"));
  const prepared = createPreviewLoginFile({ env, dir });
  assert.equal(statSync(prepared.file).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(readFileSync(prepared.file, "utf8")), env);
  prepared.cleanup();
  assert.equal(existsSync(prepared.file), false);
});

test("both verifier briefs explain how to sign into their own browser", () => {
  for (const title of ["Иконки категорий в UI", "Публикация ВП по расписанию"]) {
    const text = brief("verify", { id: 5, title, body: "x" }, "abc");
    assert.match(text, /--preview-file/);
    assert.match(text, /NEXELOQ_TEST_LOGIN\.md/);
    assert.match(text, /--preview-bridge/);
    assert.match(text, /GROSHLY_TEST_LOGIN\.md/);
  }
});

test("the documented preview login never replaces another account's session", async () => {
  const docs = readFileSync("docs/agents/NEXELOQ_TEST_LOGIN.md", "utf8");
  const source = docs.match(/В `preview_evaluate` запусти выражение:\n\n```js\n([\s\S]*?)\n```/)[1];
  const input = { files: [{ text: async () => JSON.stringify(env) }], remove() {} };
  const requests = [];
  const window = {};
  const context = {
    location: { origin: TRUSTED.site }, window,
    document: { createElement: () => input, body: { append() {} } },
    localStorage: { setItem() {} },
    fetch: async (url, options) => {
      requests.push([url, options.method ?? "GET"]);
      return { ok: true, status: 200, json: async () => url.endsWith("/auth/me") ? { user: { email: "owner@example.test" } } : onlyTest };
    },
  };
  runInNewContext(source, context);
  await input.onchange();
  assert.equal(window.testAgentLogin, "failed");
  assert.ok(!requests.some(([url, method]) => url.endsWith("/auth/login") && method === "POST"));
});

test("the documented preview login signs in only after an unauthenticated response", async () => {
  const docs = readFileSync("docs/agents/NEXELOQ_TEST_LOGIN.md", "utf8");
  const source = docs.match(/В `preview_evaluate` запусти выражение:\n\n```js\n([\s\S]*?)\n```/)[1];
  const input = { files: [{ text: async () => JSON.stringify(env) }], remove() {} };
  const calls = [];
  const storage = {};
  const window = {};
  let checks = 0;
  runInNewContext(source, {
    location: { origin: TRUSTED.site }, window,
    document: { createElement: () => input, body: { append() {} } },
    localStorage: { setItem: (key, value) => { storage[key] = value; } },
    fetch: async (url, options) => {
      calls.push([url.slice(TRUSTED.api.length), options.method ?? "GET"]);
      if (url.endsWith("/auth/me") && !checks++) return { ok: false, status: 401 };
      return { ok: true, status: 200, json: async () => url.endsWith("/workspaces") ? onlyTest : me };
    },
  });
  await input.onchange();
  assert.equal(window.testAgentLogin, "ok");
  assert.deepEqual(calls, [["/auth/me", "GET"], ["/auth/login", "POST"], ["/auth/me", "GET"], ["/workspaces", "GET"]]);
  assert.equal(storage["selected-workspace-id"], TRUSTED.workspaceId);
});
