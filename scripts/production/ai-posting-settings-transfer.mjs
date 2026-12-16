#!/usr/bin/env node
/**
 * Task 190: move a channel's AI-posting settings from the local copy to production,
 * only through the production API (no database access).
 *
 *   diff     read-only: prod settings vs the settings file, saves a "before" snapshot
 *   apply    writes the editorial fields after the owner said «закинь на прод»; needs --owner-approved
 *   rollback restores the configuration from a saved "before" snapshot; needs --owner-approved
 *
 * Usage: node scripts/production/ai-posting-settings-transfer.mjs <diff|apply|rollback>
 *          --channel <id> --workspace <name> [--file <settings.json>] [--backup <snapshot.json>]
 *          [--out <dir>] [--owner-approved]
 * Credentials: the «Main Account Matvii» block of .env.users (NEXELOQ_USERS_FILE overrides the path),
 * read inside this process, never printed. API: PRODUCTION_API_URL or https://api.nexeloq.com/api.
 */
import { readFileSync, writeFileSync, mkdirSync, chmodSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";

/** Fields the transfer writes; everything else (watermark, sources, avoidances, ending text) stays as on prod. */
export const TRANSFER_FIELDS = [
  "audience",
  "topic",
  "language",
  "historyMode",
  "variedLength",
  "emojiPolicy",
  "ending",
  "hashtags",
  "imageMode",
  "mediaPreferences",
  "spheres",
  "rubrics",
  "lengths",
  "style",
  "visualStyle",
  "visualVariety",
  "sphereWeights",
];

export function transferConfiguration(prod, source) {
  const next = { ...prod };
  for (const key of TRANSFER_FIELDS)
    if (Object.hasOwn(source, key)) next[key] = source[key];
  return next;
}

const listKeys = new Set(["mediaPreferences", "spheres", "rubrics", "lengths"]);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Human-readable diff: per field, and per id for lists. */
export function settingsDiff(before, after) {
  const lines = [];
  for (const key of [
    ...new Set([...Object.keys(before), ...Object.keys(after)]),
  ].sort()) {
    if (same(before[key], after[key])) continue;
    if (
      listKeys.has(key) &&
      Array.isArray(before[key] ?? []) &&
      Array.isArray(after[key] ?? [])
    ) {
      const old = new Map(
        (before[key] ?? []).map((item) => [item?.id ?? item?.name, item]),
      );
      const next = new Map(
        (after[key] ?? []).map((item) => [item?.id ?? item?.name, item]),
      );
      const name = (item) => `${item?.name ?? ""} (${item?.id ?? "—"})`;
      for (const [id, item] of next) {
        if (!old.has(id)) lines.push(`+ ${key}: ${name(item)}`);
        else if (!same(old.get(id), item))
          lines.push(`~ ${key}: ${name(item)}`);
      }
      for (const [id, item] of old)
        if (!next.has(id)) lines.push(`- ${key}: ${name(item)}`);
    } else {
      const show = (value) => {
        const text = JSON.stringify(value) ?? "нет";
        return text.length > 140 ? `${text.slice(0, 140)}…` : text;
      };
      lines.push(`~ ${key}: ${show(before[key])} → ${show(after[key])}`);
    }
  }
  return lines;
}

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

function args(argv) {
  const [command, ...rest] = argv;
  const options = { command };
  for (let index = 0; index < rest.length; index += 1) {
    const key = rest[index].replace(/^--/u, "");
    if (key === "owner-approved") options.ownerApproved = true;
    else options[key] = rest[++index];
  }
  return options;
}

async function client(base, users) {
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
        `${method} ${path}: HTTP ${response.status} ${data?.message ?? ""}`.trim(),
      );
    return data;
  };
  const login = await call("POST", "/auth/login", {
    body: ownerCredentials(users),
  });
  return (method, path, options = {}) =>
    call(method, path, { ...options, token: login.accessToken });
}

async function main() {
  const options = args(process.argv.slice(2));
  if (
    !["diff", "apply", "rollback"].includes(options.command) ||
    !options.channel ||
    !options.workspace
  )
    throw new Error(
      "Usage: <diff|apply|rollback> --channel <id> --workspace <name> [--file f] [--backup f] [--out dir] [--owner-approved]",
    );
  if (options.command !== "diff" && !options.ownerApproved)
    throw new Error(
      "Запись на прод только после слова владельца «закинь на прод»: добавь --owner-approved.",
    );
  const base = process.env.PRODUCTION_API_URL ?? "https://api.nexeloq.com/api";
  if (!base.startsWith("https://"))
    throw new Error("PRODUCTION_API_URL must be HTTPS.");
  const users = readFileSync(
    process.env.NEXELOQ_USERS_FILE ??
      join(homedir(), "Documents/Telegram-App/.env.users"),
    "utf8",
  );
  const out = resolve(options.out ?? ".");
  mkdirSync(out, { recursive: true });
  const api = await client(base, users);
  const workspaces = await api("GET", "/workspaces");
  const workspace = (
    Array.isArray(workspaces) ? workspaces : (workspaces?.items ?? [])
  ).find((item) => (item.name ?? item.workspace?.name) === options.workspace);
  const workspaceId = workspace?.id ?? workspace?.workspace?.id;
  if (!workspaceId)
    throw new Error(`Workspace «${options.workspace}» не найден у владельца.`);
  const path = `/telegram-channels/${options.channel}/ai-posting`;
  const read = () => api("GET", path, { workspace: workspaceId });
  const current = await read();
  const stamp = new Date().toISOString().replace(/[:.]/gu, "-");
  const snapshot = join(out, `before-${options.channel}-${stamp}.json`);
  writeFileSync(
    snapshot,
    JSON.stringify(
      {
        configurationVersion: current.configurationVersion,
        configuration: current.configuration,
      },
      null,
      1,
    ),
  );
  chmodSync(snapshot, 0o600);
  console.log(
    `снимок «до»: ${snapshot} (версия ${current.configurationVersion})`,
  );

  const target =
    options.command === "rollback"
      ? JSON.parse(readFileSync(options.backup, "utf8")).configuration
      : transferConfiguration(
          current.configuration,
          JSON.parse(readFileSync(options.file, "utf8")).configuration,
        );
  const diff = settingsDiff(current.configuration, target);
  console.log(diff.length ? diff.join("\n") : "отличий нет");
  if (options.command === "diff" || !diff.length) return;

  const saved = await api("PUT", path, {
    workspace: workspaceId,
    body: {
      configuration: target,
      expectedConfigurationVersion: current.configurationVersion,
    },
  });
  const after = await read();
  const left = settingsDiff(after.configuration, {
    ...after.configuration,
    ...Object.fromEntries(
      TRANSFER_FIELDS.filter((key) => Object.hasOwn(target, key)).map((key) => [
        key,
        target[key],
      ]),
    ),
  });
  console.log(
    `записано: версия ${current.configurationVersion} → ${saved.configurationVersion ?? after.configurationVersion}; ` +
      (left.length
        ? `после записи отличаются (нормализация API): ${left.join("; ")}`
        : "проверка после записи: совпадает"),
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(
      `[transfer] ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  });
}
