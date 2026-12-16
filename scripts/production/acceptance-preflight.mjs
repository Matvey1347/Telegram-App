#!/usr/bin/env node
/**
 * Read-only preflight for agent acceptance on production (R98).
 *
 * It confirms two facts before any manual acceptance step:
 *   1. version: the deployed Nexeloq API commit equals the expected commit;
 *   2. scope: one workspace has at least two distinct private test channels
 *      that pass the same guard the publication smoke enforces.
 *
 * It opens no network or database connection and reads no credentials. The
 * caller supplies the deployed SHA (from a read-only Railway deployment list)
 * and the channel rows (from a SELECT-only query), both as plain values.
 * Output contains counts and check results only, never chat IDs or tokens.
 *
 * Usage:
 *   node scripts/production/acceptance-preflight.mjs \
 *     --expected-sha <40-hex> --deployed-sha <40-hex> --channels <rows.json> [--required-channels <n>]
 *
 * --required-channels defaults to 2 (two-channel publication smoke). Use 1 only for
 * single-channel acceptance; the smoke guard itself is unchanged.
 *
 * <rows.json> is an array of objects with: id, workspaceId, title, username,
 * currentSubscribersCount, hasTelegramChat.
 */
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

// Titles allowed for private acceptance fixtures. The publication smoke
// imports this same list, so the two guards cannot drift apart.
export const TEST_CHANNEL_TITLES = Object.freeze(["Test", "Test 2", "Test2", "Test4", "Test Hi Bot"]);
export const TEST_CHANNEL_MAX_SUBSCRIBERS = 5;
// Two-channel publication smoke (ad + VP). It keeps this default and its
// guard; single-channel acceptance passes --required-channels 1 explicitly.
export const REQUIRED_DISTINCT_TEST_CHANNELS = 2;

const SHA_PATTERN = /^[0-9a-f]{40}$/u;

/** Same rule the smoke guard applied inline: private title, no public username, has chat, tiny audience. */
export function isGuardEligibleTestChannel(channel) {
  return (
    TEST_CHANNEL_TITLES.includes(channel.title) &&
    !channel.username &&
    channel.hasTelegramChat === true &&
    typeof channel.currentSubscribersCount === "number" &&
    channel.currentSubscribersCount <= TEST_CHANNEL_MAX_SUBSCRIBERS
  );
}

function validateChannelRows(channels) {
  if (!Array.isArray(channels)) throw new TypeError("Channel rows must be an array");
  for (const row of channels) {
    if (!row || typeof row !== "object" || typeof row.id !== "string" || typeof row.workspaceId !== "string") {
      throw new TypeError("Each channel row needs string id and workspaceId");
    }
  }
}

/** Pure evaluation. Returns { ok, checks } and never includes identifiers. */
export function evaluateAcceptancePreflight({
  expectedSha,
  deployedSha,
  channels,
  requiredChannels = REQUIRED_DISTINCT_TEST_CHANNELS,
}) {
  validateChannelRows(channels);
  if (!Number.isInteger(requiredChannels) || requiredChannels < 1) {
    throw new TypeError("requiredChannels must be a positive integer");
  }
  const checks = [];

  const shaValid = SHA_PATTERN.test(expectedSha ?? "") && SHA_PATTERN.test(deployedSha ?? "");
  const versionOk = shaValid && expectedSha === deployedSha;
  checks.push({
    name: "version",
    ok: versionOk,
    detail: !shaValid
      ? "expected and deployed SHA must be full lowercase 40-character commit IDs"
      : versionOk
        ? "deployed Nexeloq API commit matches the expected commit"
        : "deployed Nexeloq API commit differs from the expected commit",
  });

  // Count distinct eligible channel IDs per workspace; duplicated rows count once.
  const eligibleByWorkspace = new Map();
  for (const row of channels) {
    if (!isGuardEligibleTestChannel(row)) continue;
    const ids = eligibleByWorkspace.get(row.workspaceId) ?? new Set();
    ids.add(row.id);
    eligibleByWorkspace.set(row.workspaceId, ids);
  }
  const bestCount = Math.max(0, ...[...eligibleByWorkspace.values()].map((ids) => ids.size));
  const scopeOk = bestCount >= requiredChannels;
  checks.push({
    name: "scope",
    ok: scopeOk,
    detail: scopeOk
      ? `a workspace has ${bestCount} guard-eligible private test channels (needs ${requiredChannels})`
      : `no workspace has ${requiredChannels} guard-eligible private test channels; best has ${bestCount}`,
  });

  return { ok: checks.every((check) => check.ok), checks };
}

const USAGE = "Usage: --expected-sha <sha> --deployed-sha <sha> --channels <rows.json> [--required-channels <n>, default 2]";

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (!["--expected-sha", "--deployed-sha", "--channels", "--required-channels"].includes(key) || value === undefined || value.startsWith("--")) {
      throw new Error(USAGE);
    }
    options[key.slice(2)] = value;
  }
  if (!options["expected-sha"] || !options["deployed-sha"] || !options.channels) {
    throw new Error(USAGE);
  }
  const requiredChannels = options["required-channels"] === undefined
    ? REQUIRED_DISTINCT_TEST_CHANNELS
    : Number(options["required-channels"]);
  if (!Number.isInteger(requiredChannels) || requiredChannels < 1) {
    throw new Error("--required-channels must be a positive integer");
  }
  return { ...options, requiredChannels };
}

/** CLI entry. Returns the exit code; `readJson` is injectable for tests. */
export async function runAcceptancePreflight(argv, { readJson = async (path) => JSON.parse(await readFile(path, "utf8")), out = console.log } = {}) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    out(JSON.stringify({ ok: false, error: error.message }));
    return 2;
  }
  let result;
  try {
    const channels = await readJson(options.channels);
    result = evaluateAcceptancePreflight({
      expectedSha: options["expected-sha"],
      deployedSha: options["deployed-sha"],
      channels,
      requiredChannels: options.requiredChannels,
    });
  } catch (error) {
    out(JSON.stringify({ ok: false, error: `Preflight input rejected: ${error.message}` }));
    return 2;
  }
  out(JSON.stringify(result, null, 2));
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runAcceptancePreflight(process.argv.slice(2));
}
