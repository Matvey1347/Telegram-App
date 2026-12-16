#!/usr/bin/env node
/**
 * Task 190: move one channel's AI-posting settings from the local copy to production,
 * only through the production API (no database access).
 *
 *   diff      read-only. Saves a snapshot of prod (identity, version, content hash, full configuration)
 *             and the hash of the planned configuration, prints a redacted diff.
 *   apply     after the owner said «закинь на прод»: --owner-approved --snapshot <diff snapshot>.
 *             Refuses when prod, the settings file or the identity differ from what the diff showed.
 *             Writes a receipt with the version and hash it wrote.
 *   rollback  --owner-approved --receipt <apply receipt>. Restores the whole "before" snapshot only while
 *             prod still holds exactly what apply wrote, then compares the whole configuration.
 *
 * Write scope (PUT /telegram-channels/:id/ai-posting, one transaction, this channel only):
 * TelegramAiPostingSettings.configuration (+configurationVersion), TelegramAiPostingIdea (audience, topic,
 * language) and the channel's TelegramAiPostingSphere/Rubric/Length rows, recreated from the configuration
 * (RubricLength links cascade). Mode, draft expiry, autopilot, budgets, posts and drafts are not sent.
 *
 * Identity: --workspace-id --workspace-name --channel --channel-title, all checked against prod and the snapshot.
 * Credentials: the «Main Account Matvii» block of .env.users (NEXELOQ_USERS_FILE overrides), read in-process.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, chmodSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";

/** Editorial fields the transfer writes; watermark, sources, avoidances and the rest stay as on prod. */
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
export const WRITE_SCOPE =
  "TelegramAiPostingSettings.configuration, TelegramAiPostingIdea, сферы/рубрики/длины этого канала";

const canonical = (value) =>
  Array.isArray(value)
    ? `[${value.map(canonical).join(",")}]`
    : value && typeof value === "object"
      ? `{${Object.keys(value)
          .sort()
          .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
          .join(",")}}`
      : JSON.stringify(value ?? null);
export const contentHash = (value) =>
  createHash("sha256").update(canonical(value)).digest("hex");

export function transferConfiguration(prod, source) {
  const next = { ...prod };
  for (const key of TRANSFER_FIELDS)
    if (Object.hasOwn(source, key)) next[key] = source[key];
  return next;
}

const sensitiveKey =
  /token|secret|password|passwd|cookie|session|api.?key|credential|authorization/iu;
/** Redacts credentials in URLs, token-like query values and bot tokens inside any printed text. */
export function redact(text) {
  return String(text)
    .replace(/(https?:\/\/)[^/\s:@]+:[^/\s@]+@/giu, "$1<скрыто>@")
    .replace(
      /([?&](?:token|key|secret|sig|signature|access_token|auth)=)[^&\s)"]+/giu,
      "$1<скрыто>",
    )
    .replace(/\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/gu, "<скрыт токен бота>");
}
const masked = (value) =>
  `<скрыто: ${canonical(value).length} симв., sha256 ${contentHash(value).slice(0, 12)}>`;
function show(key, value) {
  if (sensitiveKey.test(key)) return masked(value);
  const text = redact(JSON.stringify(value) ?? "нет");
  return text.length > 140 ? `${text.slice(0, 140)}…` : text;
}

const listKeys = new Set(["mediaPreferences", "spheres", "rubrics", "lengths"]);
/** Redacted diff: per field, and per id for lists. */
export function settingsDiff(before, after) {
  const lines = [];
  for (const key of [
    ...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]),
  ].sort()) {
    if (canonical(before?.[key]) === canonical(after?.[key])) continue;
    if (
      listKeys.has(key) &&
      Array.isArray(before?.[key] ?? []) &&
      Array.isArray(after?.[key] ?? [])
    ) {
      const byId = (list) =>
        new Map((list ?? []).map((item) => [item?.id ?? item?.name, item]));
      const old = byId(before?.[key]);
      const next = byId(after?.[key]);
      const name = (item) => redact(`${item?.name ?? ""} (${item?.id ?? "—"})`);
      for (const [id, item] of next) {
        if (!old.has(id)) lines.push(`+ ${key}: ${name(item)}`);
        else if (canonical(old.get(id)) !== canonical(item))
          lines.push(`~ ${key}: ${name(item)}`);
      }
      for (const [id, item] of old)
        if (!next.has(id)) lines.push(`- ${key}: ${name(item)}`);
    } else
      lines.push(
        `~ ${key}: ${show(key, before?.[key])} → ${show(key, after?.[key])}`,
      );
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

/** Reads prod and checks it is exactly the expected workspace and channel (ids and names). */
async function identify(api, expected) {
  const list = await api("GET", "/workspaces");
  const workspaces = (Array.isArray(list) ? list : (list?.items ?? [])).map(
    (item) => ({
      id: item.id ?? item.workspace?.id,
      name: item.name ?? item.workspace?.name,
    }),
  );
  const workspace = workspaces.find((item) => item.id === expected.workspaceId);
  if (!workspace || workspace.name !== expected.workspaceName)
    throw new Error(
      `Workspace не совпадает: ожидался «${expected.workspaceName}» (${expected.workspaceId}).`,
    );
  const settings = await api(
    "GET",
    `/telegram-channels/${expected.channelId}/ai-posting`,
    { workspace: workspace.id },
  );
  if (
    settings?.channel?.id !== expected.channelId ||
    settings?.channel?.title !== expected.channelTitle
  )
    throw new Error(
      `Канал не совпадает: ожидался «${expected.channelTitle}» (${expected.channelId}), на проде «${settings?.channel?.title ?? "—"}».`,
    );
  return { settings, workspaceId: workspace.id };
}

const identityOf = (value) => ({
  workspaceId: value.workspaceId,
  workspaceName: value.workspaceName,
  channelId: value.channelId,
  channelTitle: value.channelTitle,
});
function sameIdentity(a, b, what) {
  if (canonical(identityOf(a)) !== canonical(identityOf(b)))
    throw new Error(
      `${what} относится к другому каналу или workspace: ${redact(JSON.stringify(identityOf(a)))}.`,
    );
}

/**
 * Core flow with injected I/O, so the safety rules are testable without the network.
 * io: { api(method, path, {workspace, body}), readJson(path), writeJson(path, value), log(line), now() }
 */
export async function run(options, io) {
  const { command } = options;
  if (!["diff", "apply", "rollback"].includes(command))
    throw new Error("Команда: diff | apply | rollback.");
  if (command !== "diff" && !options.ownerApproved)
    throw new Error(
      "Запись на прод только после слова владельца «закинь на прод»: добавь --owner-approved.",
    );
  const expected = identityOf(options);
  if (Object.values(expected).some((value) => !value))
    throw new Error(
      "Нужны --workspace-id, --workspace-name, --channel и --channel-title.",
    );
  const stamp = io.now().toISOString().replace(/[:.]/gu, "-");
  const path = `/telegram-channels/${expected.channelId}/ai-posting`;

  if (command === "rollback") {
    const receipt = io.readJson(options.receipt);
    sameIdentity(receipt, expected, "Квитанция apply");
    const before = io.readJson(receipt.snapshotPath);
    sameIdentity(before, expected, "Снимок «до»");
    if (contentHash(before.configuration) !== before.configurationHash)
      throw new Error("Снимок «до» повреждён: хеш не совпадает.");
    const { settings, workspaceId } = await identify(io.api, expected);
    if (
      settings.configurationVersion !== receipt.writtenVersion ||
      contentHash(settings.configuration) !== receipt.writtenHash
    ) {
      io.log(
        settingsDiff(
          receipt.writtenConfiguration ?? {},
          settings.configuration,
        ).join("\n"),
      );
      throw new Error(
        `После apply настройки на проде меняли (версия ${settings.configurationVersion}, apply записал ${receipt.writtenVersion}). Откат остановлен.`,
      );
    }
    io.log(
      `откат: ${settingsDiff(settings.configuration, before.configuration).length} отличий; область записи: ${WRITE_SCOPE}`,
    );
    await io.api("PUT", path, {
      workspace: workspaceId,
      body: {
        configuration: before.configuration,
        expectedConfigurationVersion: settings.configurationVersion,
      },
    });
    const after = (await identify(io.api, expected)).settings;
    const left = settingsDiff(before.configuration, after.configuration);
    if (left.length)
      throw new Error(
        `После отката конфигурация не совпадает со снимком «до»:\n${left.join("\n")}`,
      );
    io.log(
      `откат выполнен: версия ${after.configurationVersion}, конфигурация совпадает со снимком «до»`,
    );
    return { code: 0 };
  }

  const source = io.readJson(options.file).configuration;
  if (command === "diff") {
    const { settings } = await identify(io.api, expected);
    const target = transferConfiguration(settings.configuration, source);
    const snapshotPath = join(
      options.out,
      `before-${expected.channelId}-${stamp}.json`,
    );
    io.writeJson(snapshotPath, {
      kind: "ai-posting-settings-snapshot",
      ...expected,
      takenAt: io.now().toISOString(),
      configurationVersion: settings.configurationVersion,
      configurationHash: contentHash(settings.configuration),
      targetHash: contentHash(target),
      configuration: settings.configuration,
    });
    io.log(
      `снимок «до»: ${snapshotPath} (версия ${settings.configurationVersion}); область записи при apply: ${WRITE_SCOPE}`,
    );
    const diff = settingsDiff(settings.configuration, target);
    io.log(diff.length ? diff.join("\n") : "отличий нет");
    return { code: 0, snapshotPath };
  }

  const snapshot = io.readJson(options.snapshot);
  sameIdentity(snapshot, expected, "Снимок diff");
  const { settings, workspaceId } = await identify(io.api, expected);
  if (
    settings.configurationVersion !== snapshot.configurationVersion ||
    contentHash(settings.configuration) !== snapshot.configurationHash
  )
    throw new Error(
      `Настройки на проде изменились после diff (версия ${settings.configurationVersion}, в diff ${snapshot.configurationVersion}). Повтори diff и покажи его владельцу.`,
    );
  const target = transferConfiguration(settings.configuration, source);
  if (contentHash(target) !== snapshot.targetHash)
    throw new Error("Файл настроек изменился после diff. Повтори diff.");
  if (!settingsDiff(settings.configuration, target).length) {
    io.log("отличий нет, запись не нужна");
    return { code: 0 };
  }
  await io.api("PUT", path, {
    workspace: workspaceId,
    body: {
      configuration: target,
      expectedConfigurationVersion: settings.configurationVersion,
    },
  });
  const after = (await identify(io.api, expected)).settings;
  const receiptPath = join(
    options.out,
    `receipt-${expected.channelId}-${stamp}.json`,
  );
  io.writeJson(receiptPath, {
    kind: "ai-posting-settings-receipt",
    ...expected,
    snapshotPath: resolve(options.snapshot),
    versionBefore: settings.configurationVersion,
    writtenVersion: after.configurationVersion,
    writtenHash: contentHash(after.configuration),
    writtenConfiguration: after.configuration,
  });
  const pick = (value) =>
    Object.fromEntries(
      TRANSFER_FIELDS.filter((key) => Object.hasOwn(target, key)).map((key) => [
        key,
        value[key],
      ]),
    );
  const left = settingsDiff(pick(target), pick(after.configuration));
  io.log(
    `записано: версия ${settings.configurationVersion} → ${after.configurationVersion}; квитанция для отката: ${receiptPath}`,
  );
  if (left.length) {
    io.log(
      `после записи отличается от плана:\n${left.join("\n")}\nпроверь и при необходимости: rollback --receipt ${receiptPath}`,
    );
    return { code: 2, receiptPath };
  }
  io.log("проверка после записи: совпадает");
  return { code: 0, receiptPath };
}

function args(argv) {
  const [command, ...rest] = argv;
  const options = { command };
  const names = {
    channel: "channelId",
    "channel-title": "channelTitle",
    "workspace-id": "workspaceId",
    "workspace-name": "workspaceName",
  };
  for (let index = 0; index < rest.length; index += 1) {
    const key = rest[index].replace(/^--/u, "");
    if (key === "owner-approved") options.ownerApproved = true;
    else options[names[key] ?? key] = rest[++index];
  }
  options.out = resolve(options.out ?? ".");
  return options;
}

async function productionApi() {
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
          `${method} ${path}: HTTP ${response.status} ${data?.message ?? ""}`.trim(),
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

if (import.meta.url === `file://${process.argv[1]}`) {
  const options = args(process.argv.slice(2));
  mkdirSync(options.out, { recursive: true });
  productionApi()
    .then((api) =>
      run(options, {
        api,
        readJson: (file) => JSON.parse(readFileSync(file, "utf8")),
        writeJson: (file, value) => {
          writeFileSync(file, JSON.stringify(value, null, 1));
          chmodSync(file, 0o600);
        },
        log: (line) => console.log(line),
        now: () => new Date(),
      }),
    )
    .then(({ code }) => process.exit(code))
    .catch((error) => {
      console.error(
        `[transfer] ${redact(error instanceof Error ? error.message : String(error))}`,
      );
      process.exit(1);
    });
}
