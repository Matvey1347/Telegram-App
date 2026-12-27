import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const { parse: parseEnv } = createRequire(new URL("../../apps/api/package.json", import.meta.url))("dotenv");

/** Where the local preview (task 180) keeps its worktree and state. */
export const previewHome = (environment = process.env) =>
  environment.NEXELOQ_LOCAL_PREVIEW_HOME || join(homedir(), ".config", "nexeloq-agents", "local-preview");

/** What the preview's API supervisor reports about its latest build (task 9978). */
export const apiBuildStatusFile = (environment = process.env) => join(previewHome(environment), "api-build.json");

/**
 * Sync state and requests live next to the preview when the repository root is
 * the preview worktree (so a manual `pnpm dev:ai-posting:sync` there talks to
 * the running launcher), otherwise in the working directory as before.
 */
export function syncStateDirectory(repoRoot, environment = process.env) {
  if (environment.NEXELOQ_LOCAL_STATE_DIR) return environment.NEXELOQ_LOCAL_STATE_DIR;
  try {
    return realpathSync(repoRoot) === realpathSync(join(previewHome(environment), "worktree")) ? previewHome(environment) : ".";
  } catch {
    return ".";
  }
}

/** Node fires a timer longer than this many hours immediately and over and over. */
const MAX_TIMER_HOURS = (2 ** 31 - 1) / 3_600_000;

/**
 * Hours between scheduled syncs, which REPLACE the local database with the
 * owner's manual AI settings in it. Off (0) everywhere by default: only an
 * explicit positive NEXELOQ_LOCAL_SYNC_HOURS turns it on, a wrong value does not.
 */
export function scheduledSyncHours(environment = process.env) {
  const value = environment.NEXELOQ_LOCAL_SYNC_HOURS?.trim() ?? "";
  const hours = /^\d+(\.\d+)?$/u.test(value) ? Number(value) : 0;
  return hours <= MAX_TIMER_HOURS ? hours : 0;
}

export const DEFAULT_AI_POSTING_API_PORT = 4310;
export const DEFAULT_AI_POSTING_WEB_PORT = 3310;
export const DEFAULT_AI_POSTING_DATABASE = "telegram_system_ai_posting";
/** Holds the owner's hand-made channel settings: created once when missing, never replaced or renamed by any command. */
export const OWNER_DATABASE = "telegram_system_ai_posting";
export const OWNER_DATABASE_REFUSAL =
  `${OWNER_DATABASE} holds the owner's settings and is never replaced, not even with --force. For a fresh copy of production use another database: NEXELOQ_LOCAL_DATABASE_NAME=<name with ai_posting>`;
/** Ports used by other local dev servers and the Docker database. Never reused here. */
export const RESERVED_LOCAL_PORTS = [3000, 3001, 4000, 4001, 5433];

/**
 * The only variables copied from the developer's .env into the isolated
 * AI-posting processes. Everything else in a root .env (bot tokens, MTProto
 * credentials, SMTP, B2, VAPID, production database) is blanked, because the
 * API loads `../../.env` itself and dotenv never overrides a set variable.
 */
export const AI_POSTING_ENV_ALLOWLIST = [
  "DATABASE_URL",
  "INTERNAL_AI_OPENAI_API_KEY",
];

/**
 * Generated images need object storage. The production B2 credentials are never
 * passed on; a dedicated TEST bucket can be supplied under separate names
 * (NEXELOQ_LOCAL_B2_KEY_ID, _APP_KEY, _BUCKET_NAME, _ENDPOINT) and is mapped
 * to B2_* for the API only. Without them images fail with
 * AI_POSTING_IMAGE_STORAGE_CONFIG_MISSING and text is still generated.
 */
/** One media folder for every checkout (the preview worktree and agents' worktrees), outside the repository. */
export const localMediaDirectory = (environment = process.env) =>
  environment.NEXELOQ_LOCAL_MEDIA_DIR || join(homedir(), ".config", "nexeloq-agents", "ai-posting-media");
export const LOCAL_TEST_BUCKET_KEYS = ["KEY_ID", "APP_KEY", "BUCKET_NAME", "ENDPOINT"];

export function localTestBucketEnvironment(environment = process.env) {
  const values = LOCAL_TEST_BUCKET_KEYS.map((key) => environment[`NEXELOQ_LOCAL_B2_${key}`]?.trim());
  if (values.some((value) => !value)) return {};
  return Object.fromEntries(LOCAL_TEST_BUCKET_KEYS.map((key, index) => [`B2_${key}`, values[index]]));
}

/**
 * Every env file the API, Prisma or Next could load by themselves. Their keys
 * are blanked in the children, because dotenv never overrides a variable that
 * is already set (even to an empty string).
 */
export const ENV_FILE_CANDIDATES = [
  ".env",
  ".env.local",
  "apps/api/.env",
  "apps/api/.env.local",
  "apps/web/.env",
  "apps/web/.env.local",
  "apps/web/.env.development",
  "apps/web/.env.development.local",
  "products/finance/.env.local",
];

function parsePort(value, fallback, name) {
  if (value === undefined || value === "") return fallback;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`${name} must be a TCP port between 1024 and 65535`);
  }
  return port;
}

export function resolveAiPostingPorts(environment = process.env) {
  const api = parsePort(environment.NEXELOQ_LOCAL_API_PORT, DEFAULT_AI_POSTING_API_PORT, "NEXELOQ_LOCAL_API_PORT");
  const web = parsePort(environment.NEXELOQ_LOCAL_WEB_PORT, DEFAULT_AI_POSTING_WEB_PORT, "NEXELOQ_LOCAL_WEB_PORT");
  if (api === web) throw new Error("NEXELOQ_LOCAL_API_PORT and NEXELOQ_LOCAL_WEB_PORT must differ");
  for (const [name, port] of [["API", api], ["web", web]]) {
    if (RESERVED_LOCAL_PORTS.includes(port)) {
      throw new Error(`The ${name} port ${port} belongs to another local dev server; choose a different one`);
    }
  }
  return { api, web };
}

const LOCAL_DATABASE_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Parses only the connection target; never returns or logs credentials. */
export function localDatabaseTarget(databaseUrl) {
  let url;
  try {
    url = new URL(databaseUrl ?? "");
  } catch {
    throw new Error("DATABASE_URL is missing or not a valid URL");
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !LOCAL_DATABASE_HOSTS.has(url.hostname.toLowerCase())) {
    throw new Error("AI posting runs only against the local Docker database (localhost); refusing the configured DATABASE_URL");
  }
  return url;
}

/** Returns the name when it is safe to use and to print; the errors never repeat it, a connection string may have been pasted. */
export function localDatabaseName(name) {
  if (!/^[a-z][a-z0-9_]{0,62}$/u.test(name)) throw new Error("NEXELOQ_LOCAL_DATABASE_NAME must be a plain lowercase identifier");
  // Dedicated naming boundary: only databases that are clearly this tool's own.
  if (!/^[a-z0-9_]*ai_posting[a-z0-9_]*$/u.test(name) || /_(next|prev)$/u.test(name)) {
    throw new Error("NEXELOQ_LOCAL_DATABASE_NAME must contain 'ai_posting' and must not end in _next or _prev");
  }
  return name;
}

/** Same Docker server, a dedicated database that never holds a production snapshot. */
export function isolatedDatabaseUrl(databaseUrl, name = DEFAULT_AI_POSTING_DATABASE) {
  localDatabaseName(name);
  const url = localDatabaseTarget(databaseUrl);
  url.pathname = `/${name}`;
  url.search = "";
  return url.toString();
}

export function readEnvFile(path) {
  return path && existsSync(path) ? parseEnv(readFileSync(path)) : {};
}

/** Keys the API would pick up from env files, set to "" so dotenv cannot fill them in. */
export function blankedEnvironment(envFileContents, allowlist = AI_POSTING_ENV_ALLOWLIST) {
  const allowed = new Set(allowlist);
  return Object.fromEntries(
    Object.keys(envFileContents).filter((key) => !allowed.has(key)).map((key) => [key, ""]),
  );
}

/**
 * The JWT secret survives launcher restarts (stored next to the preview state, mode 600), so a restart,
 * a rebuild or a refresh no longer signs the developer out. Bot-token encryption stays fresh on every start.
 */
export function persistedLocalSecrets(file = join(previewHome(), ".ai-posting-local-secrets.json")) {
  const read = () => {
    try {
      // A secret file readable by anyone but the owner is treated as leaked and replaced.
      if ((statSync(file).mode & 0o077) !== 0) return null;
      const stored = JSON.parse(readFileSync(file, "utf8"));
      const long = (value) => typeof value === "string" && value.length >= 32;
      return long(stored.jwt) && long(stored.botEncryption) ? stored : null;
    } catch {
      return null;
    }
  };
  const stored = read();
  if (stored) return { jwt: stored.jwt, botEncryption: stored.botEncryption };
  const candidate = { jwt: randomBytes(32).toString("base64url"), botEncryption: randomBytes(32).toString("base64") };
  mkdirSync(dirname(file), { recursive: true });
  try {
    // Only an unusable file is removed; another launcher's good one was returned above.
    if (!read()) rmSync(file, { force: true });
    // Exclusive create: of two launchers started together only one wins, and both then read the winner's secrets.
    writeFileSync(file, JSON.stringify(candidate), { mode: 0o600, flag: "wx" });
  } catch {
    // Lost the race to another launcher.
  }
  const saved = read();
  // An unsaved key would be lost on restart together with every connection encrypted by it.
  if (!saved) throw new Error(`Cannot save the local secrets to ${file}`);
  return { jwt: saved.jwt, botEncryption: saved.botEncryption };
}

/** @nexeloq_dev_bot, as in apps/api/src/config/local-dev-bot.ts. Env files can swap the two bots as a whole, this cannot. */
export const DEV_BOT_ID = "8781524029";

/** The children get a clean development environment, so only the launcher itself can still see that this is a server. */
export function assertLocalMachine(environment = process.env) {
  if (environment.NODE_ENV === "production" || Object.keys(environment).some((key) => key.startsWith("RAILWAY_")))
    throw new Error("this is not a local machine: NODE_ENV=production or RAILWAY_* is set");
}

/** Why the LOCAL token must not be used, or null. An empty setting refuses: nothing would prove whose bot it is. */
export function localDevBotProblem(envFileContents) {
  const value = (key) => String(envFileContents[key] ?? "").trim();
  const ids = (key) => value(key).split(",").map((id) => id.trim()).filter((id) => /^[1-9]\d*$/u.test(id));
  const botId = (key) => /^([1-9]\d*):./u.exec(value(key))?.[1];
  const local = botId("TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN"), production = botId("TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN");
  if (!local) return "TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN is not set";
  if (!production) return "TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN is not set, so the two bots cannot be told apart";
  if (local === production) return "TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN is the production bot";
  if (local !== DEV_BOT_ID) return "TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN is not the token of the Nexeloq dev bot";
  if (!ids("TELEGRAM_SYSTEM_BOT_LOCAL_BOT_IDS").includes(local)) return "the LOCAL bot is not listed in TELEGRAM_SYSTEM_BOT_LOCAL_BOT_IDS";
  if (!ids("TELEGRAM_SYSTEM_BOT_LOCAL_OWNER_IDS").length) return "TELEGRAM_SYSTEM_BOT_LOCAL_OWNER_IDS has no Telegram user id";
  // Such a stand holds real clients, so it sends nothing at all; the API refuses the same.
  if (value("TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS")) return "TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS is set: a stand that reads real accounts does not use the bot";
  return null;
}

/**
 * The dev system bot for the otherwise closed Telegram transport, never the production one. The API checks the same
 * conditions again in its transport guard. Only the owner's preview also reads what is sent to the bot: a second
 * reader would take its messages.
 */
export function localSystemBotEnvironment(envFileContents, environment = {}) {
  if (localDevBotProblem(envFileContents)) return {};
  const token = envFileContents.TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN.trim();
  return {
    TELEGRAM_SYSTEM_BOT_ENVIRONMENT: "LOCAL",
    TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: token,
    TELEGRAM_SYSTEM_BOT_LOCAL_USERNAME: envFileContents.TELEGRAM_SYSTEM_BOT_LOCAL_USERNAME?.trim() ?? "",
    TELEGRAM_SYSTEM_BOT_LOCAL_BOT_IDS: envFileContents.TELEGRAM_SYSTEM_BOT_LOCAL_BOT_IDS.trim(),
    TELEGRAM_SYSTEM_BOT_LOCAL_OWNER_IDS: envFileContents.TELEGRAM_SYSTEM_BOT_LOCAL_OWNER_IDS.trim(),
    // The id is not a secret; the production token itself never gets into the stand.
    TELEGRAM_SYSTEM_BOT_PRODUCTION_BOT_ID: envFileContents.TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN.trim().split(":")[0],
    TELEGRAM_TRANSPORT_ALLOWED_BOT_TOKEN: token,
    TELEGRAM_SYSTEM_BOT_LOCAL_POLLING: environment.NEXELOQ_LOCAL_PREVIEW === "1" ? "true" : "",
  };
}

/**
 * MTProto accounts the owner's stand may sign in and read while the Telegram transport stays closed: the ids,
 * the Telegram app they sign in with, and the CRM runtime that reads the chats. The API checks the same again in
 * its transport guard and lets nothing be sent. Only the owner's preview gets it: two stands on one session
 * would make Telegram revoke it. An empty list, or a server, gives nothing.
 */
export function localReadonlyMtprotoEnvironment(envFileContents, environment = process.env) {
  const value = (key) => String(envFileContents[key] ?? "").trim();
  const ids = value("TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS").split(",").map((id) => id.trim()).filter((id) => /^[1-9]\d{0,15}$/u.test(id));
  const server = environment.NODE_ENV === "production" || Object.keys(environment).some((key) => key.startsWith("RAILWAY_"));
  if (!ids.length || server || environment.NEXELOQ_LOCAL_PREVIEW !== "1") return {};
  return {
    TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: ids.join(","),
    TELEGRAM_API_ID: value("TELEGRAM_API_ID"),
    TELEGRAM_API_HASH: value("TELEGRAM_API_HASH"),
    CRM_RUNTIME_ENABLED: "true",
    ...(value("TELEGRAM_LOCAL_CRM_MANUAL_SEND") === "true" ? { TELEGRAM_LOCAL_CRM_MANUAL_SEND: "true" } : {}),
  };
}

/**
 * Lets the owner's stand show the production system bot from the database copy: the workspace it belongs to and
 * its public name. The bot token is never passed, so the stand cannot act as that bot. A server, or any stand
 * but the owner's preview, gives nothing.
 */
export function shownSystemBotEnvironment(envFileContents, environment = process.env) {
  const value = (key) => String(envFileContents[key] ?? "").trim();
  const TELEGRAM_SYSTEM_BOT_DASHBOARD_WORKSPACE_ID = value("TELEGRAM_SYSTEM_BOT_DASHBOARD_WORKSPACE_ID");
  const TELEGRAM_SYSTEM_BOT_PRODUCTION_USERNAME = value("TELEGRAM_SYSTEM_BOT_PRODUCTION_USERNAME");
  const server = environment.NODE_ENV === "production" || Object.keys(environment).some((key) => key.startsWith("RAILWAY_"));
  if (server || environment.NEXELOQ_LOCAL_PREVIEW !== "1") return {};
  if (!TELEGRAM_SYSTEM_BOT_DASHBOARD_WORKSPACE_ID || !TELEGRAM_SYSTEM_BOT_PRODUCTION_USERNAME) return {};
  return { TELEGRAM_SYSTEM_BOT_DASHBOARD_WORKSPACE_ID, TELEGRAM_SYSTEM_BOT_PRODUCTION_USERNAME };
}

export function aiPostingEnvironment({
  ports,
  databaseUrl,
  openAiKey,
  envFileContents = {},
  allowlist = AI_POSTING_ENV_ALLOWLIST,
  testBucket = {},
  systemBot = {},
  mtproto = {},
  shownSystemBot = {},
  secrets = { jwt: randomBytes(32).toString("base64url"), botEncryption: randomBytes(32).toString("base64") },
}) {
  const apiOrigin = `http://localhost:${ports.api}`;
  const webOrigin = `http://localhost:${ports.web}`;
  const common = {
    ...blankedEnvironment(envFileContents, allowlist),
    DATABASE_URL: databaseUrl,
    DATABASE_ENV: "local",
    NODE_ENV: "development",
  };
  return {
    api: {
      ...common,
      API_DEV_WEBPACK_PATH: "webpack.ai-posting-dev.cjs",
      PORT: String(ports.api),
      API_PORT: String(ports.api),
      API_PUBLIC_URL: apiOrigin,
      // Lets the ChatGPT subscription run on this machine without root.
      CODEX_LOCAL_HOME: join(previewHome(), "codex"),
      FRONTEND_URL: webOrigin,
      NEXT_PUBLIC_API_URL: `${apiOrigin}/api`,
      JWT_SECRET: secrets.jwt,
      // Fresh key: bot tokens copied from any other database cannot be decrypted.
      BOT_TOKEN_ENCRYPTION_KEY: secrets.botEncryption,
      INTERNAL_AI_ENABLED: openAiKey ? "true" : "false",
      INTERNAL_AI_OPENAI_API_KEY: openAiKey ?? "",
      INTERNAL_AI_LOCAL_AUTOPILOT: "false",
      // No B2 here unless a TEST bucket is given: images go to an ignored folder, served by this API.
      LOCAL_OBJECT_STORAGE_DIR: testBucket.B2_KEY_ID ? "" : localMediaDirectory(),
      LOCAL_OBJECT_STORAGE_PUBLIC_URL: testBucket.B2_KEY_ID ? "" : `${apiOrigin}/local-object-storage`,
      // Safety: no publication, scheduler, MTProto or Telegram traffic.
      TELEGRAM_TRANSPORT_DISABLED: "true",
      TELEGRAM_LOCAL_CRM_MANUAL_SEND: "",
      TELEGRAM_BOT_RUNTIME_ENVIRONMENT: "LOCAL",
      TELEGRAM_SYSTEM_BOT_ENVIRONMENT: "",
      TELEGRAM_SUPPORT_WEBHOOK_OWNER: "off",
      CRM_RUNTIME_ENABLED: "false",
      CRM_RUNTIME_PROXY_URL: "",
      INVITE_LINKS_DISCOVERY_ENABLED: "false",
      PRODUCTION_RECOVERY_ENABLED: "false",
      ...systemBot,
      ...mtproto,
      ...shownSystemBot,
      ...testBucket,
    },
    web: {
      ...blankedEnvironment(envFileContents, allowlist),
      NEXT_PUBLIC_API_URL: `${apiOrigin}/api`,
      NEXT_PUBLIC_DATABASE_ENV: "local",
    },
  };
}

/** Process environment with no inherited secrets: only what a dev server needs to run. */
export function cleanBaseEnvironment(environment = process.env) {
  const keep = ["PATH", "HOME", "SHELL", "USER", "LANG", "LC_ALL", "TMPDIR", "TERM", "NODE_OPTIONS", "COREPACK_HOME", "PNPM_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME"];
  return Object.fromEntries(keep.filter((key) => environment[key] !== undefined).map((key) => [key, environment[key]]));
}
