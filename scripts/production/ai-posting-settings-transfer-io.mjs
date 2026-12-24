import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { redact } from "./ai-posting-settings-transfer-redact.mjs";

export function ownerCredentials(text) {
  const block =
    text.split(/^# Main Account Matvii\s*$/mu)[1]?.split(/^#/mu)[0] ?? "";
  const value = (name) =>
    block
      .match(new RegExp(`^${name}=(.*)$`, "mu"))?.[1]
      ?.trim()
      .replace(/^(['"])(.*)\1$/u, "$2");
  const email = value("login");
  const password = value("password");
  if (!email || !password)
    throw new Error(
      "В .env.users нет login/password в блоке «Main Account Matvii».",
    );
  return { email, password };
}

const flagNames = {
  channel: "channelId",
  "channel-title": "channelTitle",
  "workspace-id": "workspaceId",
  "workspace-name": "workspaceName",
  file: "file",
  snapshot: "snapshot",
  receipt: "receipt",
  out: "out",
};
/** Only known flags; --owner-approved takes no value, every other flag needs one. */
export function args(argv) {
  const [command, ...rest] = argv;
  const options = { command };
  for (let index = 0; index < rest.length; index += 1) {
    const flag = rest[index];
    if (flag === "--owner-approved") {
      options.ownerApproved = true;
      continue;
    }
    const name = flagNames[flag.replace(/^--/u, "")];
    const value = rest[index + 1];
    if (!flag.startsWith("--") || !name)
      throw new Error(`Неизвестный аргумент: ${flag}`);
    if (value === undefined || value.startsWith("--"))
      throw new Error(`Нет значения для ${flag}`);
    options[name] = value;
    index += 1;
  }
  options.out = resolve(options.out ?? ".");
  return options;
}

export async function productionApi() {
  const base = process.env.PRODUCTION_API_URL ?? "https://api.nexeloq.com/api";
  if (!base.startsWith("https://"))
    throw new Error("PRODUCTION_API_URL must be HTTPS.");
  const users = readFileSync(
    process.env.NEXELOQ_USERS_FILE ??
      join(homedir(), "Documents/Telegram-App/.env.users"),
    "utf8",
  );
  const call = async (method, path, { token, workspace, body } = {}) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(workspace ? { "x-workspace-id": workspace } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;
    if (!response.ok)
      throw new Error(
        redact(
          `${method} ${path}: HTTP ${response.status} ${typeof data?.message === "string" ? data.message.slice(0, 200) : ""}`.trim(),
        ),
      );
    return data;
  };
  const login = await call("POST", "/auth/login", {
    body: ownerCredentials(users),
  });
  return (method, path, options = {}) =>
    call(method, path, { ...options, token: login.accessToken });
}
