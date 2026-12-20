import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  LoginError,
  TRUSTED,
  assertTestAdmin,
  botFromLoginUrl,
  parseTestEnv,
  persistIfTestAdmin,
  pickChat,
  publicMessage,
  saveStorage,
  sendStart,
} from "./groshly-test-login.mjs";

const env = [
  "# Main Account",
  "login=main@x",
  "password=p0",
  "# test профиль",
  'login="@tgManage770"',
  "",
  `TEST_WORKSPACE_ID=${TRUSTED.workspaceId}`,
  "# Test Agent (workspace Test only)",
  "login=agent@x",
  'password="p1"',
].join("\n");
const parsed = {
  email: "agent@x",
  password: "SECRET-PASSWORD",
  workspaceId: TRUSTED.workspaceId,
  username: "tgManage770",
};
const row = (over = {}) => ({
  peer: {
    username: "Groshly_bot",
    telegramUserId: TRUSTED.botTelegramId,
    ...over.peer,
  },
  conversations: over.conversations ?? [
    { id: "conv-1", account: { username: "tgManage770" } },
  ],
});

test("parseTestEnv takes the Test Agent pair, test workspace and test username", () => {
  assert.deepEqual(parseTestEnv(env), {
    email: "agent@x",
    password: "p1",
    workspaceId: TRUSTED.workspaceId,
    username: "tgManage770",
  });
});
test("parseTestEnv refuses a missing section, another workspace or another account", () => {
  assert.throws(() => parseTestEnv("login=a"), /Test Agent/);
  assert.throws(
    () => parseTestEnv(env.replace(TRUSTED.workspaceId, "other-ws")),
    /not Test/,
  );
  assert.throws(
    () => parseTestEnv(env.replace("@tgManage770", "@someone_else")),
    /not the test admin/,
  );
});
test("botFromLoginUrl accepts only the trusted Groshly bot", () => {
  assert.deepEqual(
    botFromLoginUrl("https://t.me/Groshly_bot?start=finlogin_abc123"),
    { bot: "Groshly_bot", token: "abc123" },
  );
  assert.throws(
    () => botFromLoginUrl("https://t.me/Evil_bot?start=finlogin_abc"),
    /unexpected bot/,
  );
  assert.throws(
    () => botFromLoginUrl("https://t.me/Groshly_bot?start=other"),
    /finlogin/,
  );
  assert.throws(
    () => botFromLoginUrl("http://t.me/Groshly_bot?start=finlogin_a"),
    /finlogin/,
  );
});
test("foreign identity: nothing is saved", () => {
  let saved = false;
  assert.throws(
    () =>
      persistIfTestAdmin(
        { telegramUser: { username: "owner" } },
        "tgManage770",
        () => {
          saved = true;
        },
      ),
    /not the test admin/,
  );
  assert.throws(
    () =>
      persistIfTestAdmin(null, "tgManage770", () => {
        saved = true;
      }),
    LoginError,
  );
  assert.equal(saved, false);
  persistIfTestAdmin(
    { telegramUser: { username: "TGmanage770" } },
    "tgManage770",
    () => {
      saved = true;
    },
  );
  assert.equal(saved, true);
  assertTestAdmin({ telegramUser: { username: "tgManage770" } }, "tgManage770");
});
test("pickChat requires the trusted peer id and the test account", () => {
  assert.equal(pickChat([row()]).id, "conv-1");
  assert.throws(
    () => pickChat([row({ peer: { telegramUserId: "1" } })]),
    /No Test workspace CRM chat/,
  );
  assert.throws(
    () =>
      pickChat([
        row({ conversations: [{ id: "c", account: { username: "owner" } }] }),
      ]),
    /No Test workspace CRM chat/,
  );
});

function fakeFetch(rows, calls) {
  return async (url, init = {}) => {
    const path = url.replace(TRUSTED.api, "");
    calls.push({ path, method: init.method ?? "GET" });
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    if (path === "/auth/login") return ok({ accessToken: "jwt-secret" });
    if (path.startsWith("/telegram-crm/inbox")) return ok({ items: rows });
    if (path.endsWith("/messages")) return ok({ message: { id: "msg-1" } });
    return {
      ok: false,
      status: 500,
      json: async () => ({ message: "SECRET-PASSWORD jwt-secret tok123" }),
    };
  };
}
test("foreign chat: no message is sent", async () => {
  const calls = [];
  const foreign = [
    row({ peer: { telegramUserId: "42" } }),
    row({ conversations: [{ id: "x", account: { username: "owner" } }] }),
  ];
  await assert.rejects(
    sendStart(fakeFetch(foreign, calls), parsed, { token: "tok123" }),
    /No Test workspace CRM chat/,
  );
  assert.equal(
    calls.some((c) => c.method === "POST" && c.path.endsWith("/messages")),
    false,
  );
});
test("trusted chat: the command goes to the picked conversation only", async () => {
  const calls = [];
  const sent = await sendStart(fakeFetch([row()], calls), parsed, {
    token: "tok123",
  });
  assert.deepEqual([sent.conversationId, sent.messageId], ["conv-1", "msg-1"]);
  assert.deepEqual(
    calls.filter((c) => c.path.endsWith("/messages")).map((c) => c.path),
    ["/telegram-crm/conversations/conv-1/messages"],
  );
});
test("errors never carry API bodies, tokens or passwords", async () => {
  const failing = async () => ({
    ok: false,
    status: 500,
    json: async () => ({ message: "SECRET-PASSWORD jwt-secret tok123" }),
  });
  const err = await sendStart(failing, parsed, { token: "tok123" }).catch(
    (e) => e,
  );
  for (const s of ["SECRET-PASSWORD", "jwt-secret", "tok123"])
    assert.equal(String(err.message).includes(s), false);
  assert.equal(
    publicMessage(new Error("boom SECRET-PASSWORD")),
    "unexpected error (details suppressed)",
  );
});

const outsideRepo = () => mkdtempSync(join(tmpdir(), "groshly-save-"));
test("saveStorage replaces a world-readable file with 0600 atomically", () => {
  const dir = outsideRepo(),
    file = join(dir, "s.json");
  writeFileSync(file, "old", { mode: 0o644 });
  chmodSync(file, 0o644);
  saveStorage(file, '{"a":1}');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dir), ["s.json"]);
});
test("saveStorage refuses symlinks and repository paths", () => {
  const dir = outsideRepo(),
    target = join(dir, "target"),
    link = join(dir, "link.json");
  writeFileSync(target, "keep");
  symlinkSync(target, link);
  assert.throws(() => saveStorage(link, "x"), /symlink/);
  const repo = outsideRepo();
  mkdirSync(join(repo, ".git"));
  assert.throws(
    () => saveStorage(join(repo, "sub/s.json"), "x"),
    /inside a repository/,
  );
  assert.equal(existsSync(join(repo, "sub/s.json")), false);
});
