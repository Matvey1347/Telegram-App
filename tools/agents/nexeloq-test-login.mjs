#!/usr/bin/env node
// Prod Nexeloq browser session as Test Agent in workspace Test, no owner involved.
// CLI: signs in (or reuses a live session) and saves the Playwright storageState.
// Import `openTestAgent()` to get a signed-in browser for an acceptance scenario.
// Credentials come from .env.users inside this process; only our own fixed
// messages are printed, never API bodies, tokens, cookies or the login.
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  LoginError,
  ROOTS,
  TRUSTED as GROSHLY,
  loadChromium,
  parseTestEnv,
  publicMessage,
  saveStorage,
} from "./groshly-test-login.mjs";

/** Fixed in code: env files may not redirect the login to another workspace or host. */
export const TRUSTED = {
  workspaceId: GROSHLY.workspaceId,
  site: "https://www.nexeloq.com",
  api: GROSHLY.api,
};
export const STORAGE_FILE = join(
  homedir(),
  ".config/nexeloq-agents/nexeloq-test-storage.json",
);
const MIN_LEFT_MS = 6 * 60 * 60_000;
const bad = (msg) => new LoginError(msg);

/** Saved state if its session cookie lives long enough for a scenario, else null. */
export function readSavedState(file, now = Date.now()) {
  try {
    if (lstatSync(file).isSymbolicLink()) return null;
    const state = JSON.parse(readFileSync(file, "utf8"));
    const host = new URL(TRUSTED.api).hostname;
    const cookie = state.cookies.find(
      (c) => c.name === "session" && c.domain.replace(/^\./, "") === host,
    );
    return cookie && cookie.expires * 1000 - now > MIN_LEFT_MS ? state : null;
  } catch {
    return null;
  }
}

/** Test Agent belongs to Test only: any other membership means a wrong account. */
export function assertTestAgent(me, workspaces, email) {
  if (me?.user?.email?.toLowerCase() !== email.toLowerCase())
    throw bad("Session is not Test Agent: stopping, nothing saved");
  const ids = Array.isArray(workspaces) ? workspaces.map((w) => w.id) : [];
  if (ids.length !== 1 || ids[0] !== TRUSTED.workspaceId)
    throw bad("Account is not limited to workspace Test: stopping, nothing saved");
}

async function request(context, method, path, data) {
  let res;
  try {
    res = await context.request.fetch(`${TRUSTED.api}${path}`, {
      method,
      data,
      timeout: 20_000,
      headers: { origin: TRUSTED.site, "x-workspace-id": TRUSTED.workspaceId },
    });
  } catch {
    throw bad(`Nexeloq API ${method} ${path} unreachable`);
  }
  if (!res.ok()) throw bad(`Nexeloq API ${method} ${path} -> ${res.status()}`);
  return res.json();
}

export async function verifySession(context, env) {
  const me = await request(context, "GET", "/auth/me");
  assertTestAgent(me, await request(context, "GET", "/workspaces"), env.email);
}

/** Signs the context in through the API; the session cookie stays in the context. */
export async function signIn(context, env) {
  await request(context, "POST", "/auth/login", {
    email: env.email,
    password: env.password,
  });
  await verifySession(context, env);
}

/** Selects workspace Test in the page and proves that the app does not ask to log in. */
export async function enterWorkspace(page) {
  await page.goto(`${TRUSTED.site}/login`, { waitUntil: "domcontentloaded" });
  await page.evaluate((id) => {
    localStorage.setItem("selected-workspace-id", id);
    localStorage.setItem("telegram_system_session_state", "active");
  }, TRUSTED.workspaceId);
  const session = page.waitForResponse(
    (r) => r.url() === `${TRUSTED.api}/auth/me`,
    { timeout: 20_000 },
  ).catch(() => null);
  await page.goto(TRUSTED.site, { waitUntil: "domcontentloaded" });
  const checked = await session;
  if (!checked) throw bad("The app did not check the session within 20 s");
  if (!checked.ok()) throw bad("The app rejected the session");
  await page.waitForTimeout(1500); // a rejected session redirects to /login here
  if (new URL(page.url()).pathname.endsWith("/login"))
    throw bad("The app asks to log in again");
}

function readEnv() {
  const file = ROOTS.map((r) => join(r, ".env.users")).find(existsSync);
  if (!file) throw bad(".env.users not found");
  return parseTestEnv(readFileSync(file, "utf8"));
}

/** A short-lived upload for the verifier's own browser; never log its contents. */
export function createPreviewLoginFile({ env = readEnv(), dir = tmpdir() } = {}) {
  const folder = mkdtempSync(join(dir, "nexeloq-preview-login-"));
  const file = join(folder, "login.json");
  try {
    writeFileSync(file, JSON.stringify({ email: env.email, password: env.password }), { flag: "wx", mode: 0o600 });
  } catch (e) {
    rmSync(folder, { recursive: true, force: true });
    throw e;
  }
  return { file, cleanup: () => rmSync(folder, { recursive: true, force: true }) };
}

/** Signed-in `{ browser, context, page, reused }`; the caller closes `browser`. */
export async function openTestAgent({
  headless = true,
  viewport = { width: 1440, height: 900 },
  file = STORAGE_FILE,
  env = readEnv(),
  chromium,
} = {}) {
  const launcher = chromium ?? (await loadChromium());
  const browser = await launcher.launch({ channel: "chrome", headless });
  try {
    const saved = readSavedState(file);
    if (saved) {
      const context = await browser.newContext({ viewport, storageState: saved });
      try {
        await verifySession(context, env);
        const page = await context.newPage();
        await enterWorkspace(page);
        return { browser, context, page, reused: true };
      } catch {
        await context.close(); // stale session: sign in again below
      }
    }
    const context = await browser.newContext({ viewport });
    await signIn(context, env);
    const page = await context.newPage();
    await enterWorkspace(page);
    saveStorage(file, JSON.stringify(await context.storageState()));
    return { browser, context, page, reused: false };
  } catch (e) {
    await browser.close().catch(() => {});
    throw e;
  }
}

async function main() {
  if (process.argv[2] === "--preview-file") {
    const prepared = createPreviewLoginFile();
    console.log(`Temporary login file (expires in 2 minutes): ${prepared.file}`);
    const cleanup = () => { prepared.cleanup(); process.exit(0); };
    process.once("SIGINT", cleanup);
    process.once("SIGTERM", cleanup);
    setTimeout(cleanup, 120_000);
    return;
  }
  const { browser, reused } = await openTestAgent();
  await browser.close();
  console.log(
    `OK, Test Agent, workspace Test (${reused ? "session reused" : "new session"}): ${STORAGE_FILE}`,
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`FAIL: ${publicMessage(e)}`);
    process.exit(1);
  });
}
