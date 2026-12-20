#!/usr/bin/env node
// Groshly browser login as the TEST admin (@tgManage770), no owner involved.
// Flow: the Groshly web page asks for a `finlogin_<token>` challenge; the CRM of
// workspace Test (Test Agent) sends `/start finlogin_<token>` to the Groshly bot
// from the connected MTProto account; the page picks up the approval; the sent
// message is then deleted through the CRM so the token does not stay in history.
// Credentials come from .env.users inside this process. Every printed error is
// one of our own fixed messages: raw API/library errors are never shown.
import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeSync,
  chmodSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, parse } from "node:path";
import { fileURLToPath } from "node:url";

/** Independent trusted identity: env files may not redirect the login elsewhere. */
export const TRUSTED = {
  username: "tgManage770",
  bot: "Groshly_bot",
  botTelegramId: "8860937633",
  workspaceId: "97fe8181-8922-4706-9325-9cc98af24b62", // workspace Test
  site: "https://groshly.nexeloq.com",
  api: "https://api.nexeloq.com/api",
};
export const STORAGE_FILE = join(
  homedir(),
  ".config/nexeloq-agents/groshly-test-storage.json",
);

export class LoginError extends Error {}
const bad = (msg) => new LoginError(msg);
export const publicMessage = (e) =>
  e instanceof LoginError ? e.message : "unexpected error (details suppressed)";

const unquote = (v) => v.trim().replace(/^(["'])(.*)\1$/, "$2");
const field = (block, key) =>
  unquote(block.match(new RegExp(`^${key}=(.*)$`, "m"))?.[1] ?? "");

export function parseTestEnv(text, trusted = TRUSTED) {
  const agent = text.split("# Test Agent")[1];
  if (!agent) throw bad("Test Agent section is missing in .env.users");
  const test = text.split("# test профиль")[1]?.split("\n\n")[0] ?? "";
  const out = {
    email: field(agent, "login"),
    password: field(agent, "password"),
    workspaceId: field(text, "TEST_WORKSPACE_ID"),
    username: field(test, "login").replace(/^@/, ""),
  };
  if (!out.email || !out.password)
    throw bad(".env.users: Test Agent credentials are empty");
  if (out.workspaceId !== trusted.workspaceId)
    throw bad(".env.users: workspace is not Test");
  if (out.username.toLowerCase() !== trusted.username.toLowerCase())
    throw bad(".env.users: test account is not the test admin");
  return out;
}

export function botFromLoginUrl(url, trusted = TRUSTED) {
  const m = /^https:\/\/t\.me\/([^/?]+)\?start=finlogin_([\w-]+)$/.exec(
    url ?? "",
  );
  if (!m) throw bad("Unexpected finlogin challenge link");
  if (m[1].toLowerCase() !== trusted.bot.toLowerCase())
    throw bad("Challenge belongs to an unexpected bot");
  return { bot: m[1], token: m[2] };
}

export function assertTestAdmin(profile, expected) {
  const got = profile?.telegramUser?.username;
  if (typeof got !== "string" || got.toLowerCase() !== expected.toLowerCase()) {
    throw bad("Session is not the test admin: stopping, nothing saved");
  }
}

/** Saves only for the test admin; `save` is never called otherwise. */
export function persistIfTestAdmin(profile, expected, save) {
  assertTestAdmin(profile, expected);
  save();
}

/** The only chat the login command may go to: trusted account <-> trusted Groshly bot. */
export function pickChat(rows, trusted = TRUSTED) {
  for (const row of rows) {
    const peer = row.peer;
    if (peer?.username?.toLowerCase() !== trusted.bot.toLowerCase()) continue;
    if (String(peer.telegramUserId) !== trusted.botTelegramId) continue;
    const chat = row.conversations?.find(
      (c) =>
        c.account?.username?.toLowerCase() === trusted.username.toLowerCase(),
    );
    if (chat?.id) return chat;
  }
  throw bad(
    "No Test workspace CRM chat between the test admin and the Groshly bot",
  );
}

export function saveStorage(file, data) {
  const dir = dirname(file);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  for (let d = realpathSync(dir); ; d = dirname(d)) {
    if (existsSync(join(d, ".git")))
      throw bad("Storage path is inside a repository: refusing to write");
    if (d === parse(d).root) break;
  }
  if (existsSync(file) && lstatSync(file).isSymbolicLink())
    throw bad("Storage file is a symlink: refusing to write");
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = openSync(tmp, "wx", 0o600); // created private, content written afterwards
  try {
    writeSync(fd, data);
    fsyncSync(fd);
    closeSync(fd);
    renameSync(tmp, file); // atomic; replaces a pre-existing file of any mode
  } catch {
    try {
      closeSync(fd);
    } catch {
      /* already closed */
    }
    try {
      unlinkSync(tmp);
    } catch {
      /* nothing to remove */
    }
    throw bad("Could not write the storage file");
  }
}

async function call(fetchImpl, env, path, init = {}, token) {
  let res;
  try {
    res = await fetchImpl(`${TRUSTED.api}${path}`, {
      ...init,
      signal: AbortSignal.timeout(20_000),
      headers: {
        "content-type": "application/json",
        "x-workspace-id": env.workspaceId,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    });
  } catch {
    throw bad(
      `Nexeloq API ${init.method ?? "GET"} ${path.split(/[?/]/)[1]} unreachable`,
    );
  }
  if (!res.ok)
    throw bad(
      `Nexeloq API ${init.method ?? "GET"} ${path.split(/[?/]/)[1]} -> ${res.status}`,
    );
  return res.json();
}

/** Logs in as Test Agent, checks the target chat, then sends `/start finlogin_<token>`. */
export async function sendStart(fetchImpl, env, { token }, trusted = TRUSTED) {
  const { accessToken } = await call(fetchImpl, env, "/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: env.email, password: env.password }),
  });
  let chat = null;
  for (let page = 1; page <= 5 && !chat; page += 1) {
    const inbox = await call(
      fetchImpl,
      env,
      `/telegram-crm/inbox?pageSize=100&page=${page}`,
      {},
      accessToken,
    );
    const rows = inbox.items ?? inbox.data ?? [];
    try {
      chat = pickChat(rows, trusted);
    } catch (e) {
      if (rows.length >= 100) continue;
      throw e;
    }
  }
  if (!chat)
    throw bad(
      "No Test workspace CRM chat between the test admin and the Groshly bot",
    );
  const sent = await call(
    fetchImpl,
    env,
    `/telegram-crm/conversations/${chat.id}/messages`,
    {
      method: "POST",
      body: JSON.stringify({
        text: `/start finlogin_${token}`,
        clientIdempotencyKey: `groshly-login-${randomUUID()}`,
      }),
    },
    accessToken,
  );
  return { conversationId: chat.id, messageId: sent.message.id, accessToken };
}

/** Removes the command (and its token) from CRM history and Telegram. */
export async function deleteSent(
  fetchImpl,
  env,
  { conversationId, messageId, accessToken },
) {
  const operationId = `${new Date().toISOString().slice(0, 10)}:${randomUUID()}`;
  await call(
    fetchImpl,
    env,
    `/telegram-crm/conversations/${conversationId}/message-actions`,
    {
      method: "POST",
      body: JSON.stringify({
        operationId,
        kind: "DELETE",
        messageId,
        revoke: true,
      }),
    },
    accessToken,
  );
}

async function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const envFile = [
    join(root, ".env.users"),
    join(homedir(), "Documents/Telegram-App/.env.users"),
  ].find(existsSync);
  if (!envFile) throw bad(".env.users not found");
  const env = parseTestEnv(readFileSync(envFile, "utf8"));
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ channel: "chrome", headless: true }); // fresh profile, removed on close
  let sent = null;
  let cleanupFailed = false;
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });
    const page = await context.newPage();
    page.on("popup", (p) => void p.close().catch(() => {})); // the t.me link is not needed
    const challengeResponse = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        /\/auth\/browser-challenge$/.test(r.url()),
      { timeout: 60_000 },
    );
    await page.goto(`${TRUSTED.site}/login`, { waitUntil: "domcontentloaded" });
    const challengeRes = await challengeResponse;
    if (new URL(challengeRes.url()).origin !== TRUSTED.site)
      throw bad("Challenge came from an unexpected origin");
    const challenge = botFromLoginUrl((await challengeRes.json()).loginUrl);
    await page.locator("a.groshly-login-button").click({ timeout: 30_000 }); // starts approval polling
    sent = await sendStart(fetch, env, challenge);
    const sessionUrl = challengeRes
      .url()
      .replace(/auth\/browser-challenge$/, "auth/session");
    let profile = null;
    for (let i = 0; i < 40 && !profile; i += 1) {
      await page.waitForTimeout(1500);
      const state = await (await context.request.get(sessionUrl)).json();
      if (state.authenticated) profile = state.profile;
    }
    if (!profile) throw bad("Groshly did not confirm the login within 60 s");
    assertTestAdmin(profile, TRUSTED.username);
    await page.goto(TRUSTED.site, { waitUntil: "networkidle" });
    const state = JSON.stringify(await context.storageState());
    persistIfTestAdmin(profile, TRUSTED.username, () =>
      saveStorage(STORAGE_FILE, state),
    );
    console.log(
      `OK, залогинен как тестовый админ ${profile.telegramUser.displayName}`,
    );
  } finally {
    await browser.close();
    if (sent) {
      try {
        await deleteSent(fetch, env, sent);
      } catch {
        cleanupFailed = true;
        console.error(
          `CLEANUP FAILED: delete CRM message ${sent.messageId} in conversation ${sent.conversationId} (contains a used login token)`,
        );
      }
    }
  }
  if (cleanupFailed) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`FAIL: ${publicMessage(e)}`);
    process.exit(1);
  });
}
