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
 * (RubricLength links cascade). Autopilot, budgets, posts and drafts are not sent.
 *
 * Identity: --workspace-id --workspace-name --channel --channel-title, all checked against prod and the snapshot.
 * Credentials: the «Main Account Matvii» block of .env.users (NEXELOQ_USERS_FILE overrides), read in-process.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, chmodSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  masked,
  redact,
  redactDeep,
  sensitiveKey,
} from "./ai-posting-settings-transfer-redact.mjs";
export { redact, redactDeep } from "./ai-posting-settings-transfer-redact.mjs";
import { args, productionApi } from "./ai-posting-settings-transfer-io.mjs";
export { args, ownerCredentials } from "./ai-posting-settings-transfer-io.mjs";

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
  // Top-level setting next to `configuration`; see flatSettings/writeBody. The mode is NOT here: GET shows
  // a stored AUTOPILOT as TEST, so it is owned by the autopilot slice and never written by this script.
  "draftExpirationDays",
];
export const WRITE_SCOPE =
  "TelegramAiPostingSettings.configuration, TelegramAiPostingIdea, сферы/рубрики/длины этого канала";

/** Settings as one flat object: `configuration` plus the top-level draft expiry. */
export function flatSettings(settings) {
  const flat = { ...(settings?.configuration ?? {}) };
  if (settings?.draftExpirationDays !== undefined)
    flat.draftExpirationDays = settings.draftExpirationDays;
  return flat;
}
/** PUT body for a flat object: the inverse of flatSettings. */
export function writeBody(flat, expectedConfigurationVersion) {
  const { draftExpirationDays, ...configuration } = flat;
  return {
    configuration,
    expectedConfigurationVersion,
    ...(draftExpirationDays === undefined ? {} : { draftExpirationDays }),
  };
}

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
/** Prod re-saves the spheres, rubrics and lengths (it may assign other ids and returns the rows sorted by name),
 * so after a write the content is compared by meaning: row ids are dropped, references between rows
 * (parentId, sphereId, lengthIds, mediaPreferenceId) are replaced by the name of the referenced row and the
 * spheres, rubrics and lengths are compared as sets (prod returns them sorted by itself; the order of
 * mediaPreferences and everything else still counts). */
const unorderedLists = new Set(["spheres", "rubrics", "lengths"]);
const idLists = ["mediaPreferences", "spheres", "rubrics", "lengths"];
const normalizeContent = (config) => {
  const names = {};
  for (const key of idLists)
    names[key] = new Map(
      (Array.isArray(config[key]) ? config[key] : []).map((row) => [
        row?.id,
        row?.name,
      ]),
    );
  // A subsphere is identified by its parent's name plus its own, so equal names under different parents stay distinct.
  const plainNames = new Map(names.spheres);
  const parentName = (row) =>
    row?.parentId == null ? "" : (plainNames.get(row.parentId) ?? row.parentId);
  const sphereRows = new Map(
    (Array.isArray(config.spheres) ? config.spheres : []).map((row) => [
      row?.id,
      row,
    ]),
  );
  for (const [id, row] of sphereRows)
    names.spheres.set(id, `${parentName(row)}/${row?.name}`);
  const ref = (key, id) => (id == null ? null : (names[key].get(id) ?? id));
  const refs = {
    spheres: { parentId: "spheres", mediaPreferenceId: "mediaPreferences" },
    rubrics: { sphereId: "spheres" },
  };
  const out = {};
  for (const [key, value] of Object.entries(config)) {
    if (!idLists.includes(key) || !Array.isArray(value)) {
      out[key] = value;
      continue;
    }
    const rows = value.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return item;
      const { id: _id, ...row } = item;
      for (const [field, target] of Object.entries(refs[key] ?? {}))
        if (Object.hasOwn(row, field)) row[field] = ref(target, row[field]);
      if (key === "rubrics" && Array.isArray(row.lengthIds))
        row.lengthIds = row.lengthIds.map((id) => ref("lengths", id)).sort();
      return row;
    });
    out[key] = unorderedLists.has(key)
      ? rows.sort((x, y) => (canonical(x) < canonical(y) ? -1 : 1))
      : rows;
  }
  return out;
};
const sameContent = (a, b) =>
  contentHash(normalizeContent(a)) === contentHash(normalizeContent(b));

export function transferConfiguration(prod, source) {
  const next = { ...prod };
  for (const key of TRANSFER_FIELDS)
    if (Object.hasOwn(source, key)) next[key] = source[key];
  return next;
}

function show(key, value) {
  if (sensitiveKey.test(key)) return masked(value);
  const text = redact(JSON.stringify(redactDeep(value)) ?? "нет");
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
  return {
    settings: { ...settings, configuration: flatSettings(settings) },
    workspaceId: workspace.id,
  };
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
/** Checks that need no network: command, owner approval, identity and the files each command needs. */
export function preflight(options) {
  const { command } = options;
  if (!["diff", "apply", "rollback"].includes(command))
    throw new Error("Команда: diff | apply | rollback.");
  if (command !== "diff" && options.ownerApproved !== true)
    throw new Error(
      "Запись на прод только после слова владельца «закинь на прод»: добавь --owner-approved.",
    );
  const expected = identityOf(options);
  if (Object.values(expected).some((value) => !value))
    throw new Error(
      "Нужны --workspace-id, --workspace-name, --channel и --channel-title.",
    );
  const needs = {
    diff: ["file"],
    apply: ["file", "snapshot"],
    rollback: ["receipt"],
  }[command];
  const missing = needs.filter((name) => !options[name]);
  if (missing.length)
    throw new Error(`Нужны: ${missing.map((name) => `--${name}`).join(", ")}.`);
  return expected;
}

export async function run(options, io) {
  const { command } = options;
  const expected = preflight(options);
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
      (receipt.stateVerified !== false &&
        contentHash(settings.configuration) !== receipt.writtenHash)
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
      body: writeBody(before.configuration, settings.configurationVersion),
    });
    const after = (await identify(io.api, expected)).settings;
    if (
      !sameContent(
        // prod fills defaults for keys a never-configured channel did not have; every key of "before" must match
        Object.fromEntries(
          Object.keys(before.configuration).map((key) => [
            key,
            after.configuration[key],
          ]),
        ),
        before.configuration,
      )
    )
      throw new Error(
        `После отката конфигурация не совпадает со снимком «до» (sha256 отличается):\n${settingsDiff(before.configuration, after.configuration).join("\n") || "отличается порядок элементов"}`,
      );
    io.log(
      `откат выполнен: версия ${after.configurationVersion}, конфигурация совпадает со снимком «до»`,
    );
    return { code: 0 };
  }

  const sourceFile = io.readJson(options.file);
  const source = sourceFile.configuration;
  if (command === "diff") {
    const { settings, workspaceId } = await identify(io.api, expected);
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
    if (typeof sourceFile.autopilot?.enabled === "boolean") {
      const prodAutopilot = await io.api("GET", `${path}/autopilot`, {
        workspace: workspaceId,
      });
      const word = (flag) => (flag ? "включён" : "выключен");
      io.log(
        `автопилот: прод: ${word(prodAutopilot?.enabled === true)}, локально: ${word(sourceFile.autopilot.enabled)} (не переносится: включает владелец отдельно, это AI-расходы и публикации)`,
      );
    }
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
  const response = await io.api("PUT", path, {
    workspace: workspaceId,
    body: writeBody(target, settings.configurationVersion),
  });
  const written = { ...response, configuration: flatSettings(response) };
  if (
    !Number.isInteger(written?.configurationVersion) ||
    !written?.configuration
  )
    throw new Error(
      "PUT не вернул записанную конфигурацию: проверь прод вручную перед откатом.",
    );
  const receiptPath = join(
    options.out,
    `receipt-${expected.channelId}-${stamp}.json`,
  );
  const receipt = {
    kind: "ai-posting-settings-receipt",
    ...expected,
    snapshotPath: resolve(options.snapshot),
    versionBefore: settings.configurationVersion,
    writtenVersion: written.configurationVersion,
    writtenHash: contentHash(written.configuration),
    writtenConfiguration: written.configuration,
    // false until the state is re-read after the write: the PUT response may only echo the request
    stateVerified: false,
  };
  io.writeJson(receiptPath, receipt);
  // The receipt is saved before any further read: rollback must stay possible if that read fails.
  const after = (await identify(io.api, expected)).settings;
  if (after.configurationVersion !== written.configurationVersion) {
    io.log(
      `после записи (версия ${written.configurationVersion}) настройки уже изменил кто-то другой (версия ${after.configurationVersion}); откат по квитанции ${receiptPath} будет остановлен, нужна ручная проверка`,
    );
    return { code: 2, receiptPath };
  }
  // The PUT response may echo the request (new row ids, default lengths are only assigned on save), so the
  // receipt must hold what prod really stores: rollback compares against this, not against the echo.
  io.writeJson(receiptPath, {
    ...receipt,
    stateVerified: true,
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
  const left = sameContent(pick(target), pick(after.configuration))
    ? []
    : [
        settingsDiff(pick(target), pick(after.configuration)).join("\n") ||
          "отличается порядок элементов",
      ];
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

if (import.meta.url === `file://${process.argv[1]}`) {
  let options;
  try {
    options = args(process.argv.slice(2));
  } catch (error) {
    console.error(`[transfer] ${redact(error.message)}`);
    process.exit(1);
  }
  if (options.command === "export") {
    import("./ai-posting-settings-transfer-export.mjs")
      .then(({ exportLocal, localApi }) =>
        exportLocal(options, {
          api: localApi(),
          writeJson: (file, value) => {
            writeFileSync(file, JSON.stringify(value, null, 1), {
              mode: 0o600,
            });
            chmodSync(file, 0o600);
          },
          now: () => new Date(),
        }),
      )
      .then(({ fields }) => console.log(`экспорт: ${fields.join(", ")}`))
      .catch((error) => {
        console.error(`[transfer] ${redact(error.message)}`);
        process.exit(1);
      });
  } else {
    try {
      preflight(options);
    } catch (error) {
      console.error(`[transfer] ${redact(error.message)}`);
      process.exit(1);
    }
    mkdirSync(options.out, { recursive: true });
    productionApi()
      .then((api) =>
        run(options, {
          api,
          readJson: (file) => JSON.parse(readFileSync(file, "utf8")),
          writeJson: (file, value) => {
            writeFileSync(file, JSON.stringify(value, null, 1), {
              mode: 0o600,
            });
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
}
