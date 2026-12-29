// Development-only: API-equivalent price of agent tokens, so the owner sees
// each task in dollars as well as in subscription percent. Subscriptions are
// flat-rate; this is what the same tokens would cost on the public API.
// Rates come from T3's local price table when present, else the list below.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// USD per token: input, output, cache read, cache write, and for Claude the
// cache write that lives an hour (the fourth rate is the five-minute one).
const FALLBACK = {
  "claude-opus-5-6": [4e-6, 2e-5, 2e-7, 5e-6, 8e-6],
  "claude-sonnet-5-6": [2e-6, 1e-5, 1e-7, 2.5e-6, 4e-6],
  "claude-opus-5-5": [4e-6, 2e-5, 2e-7, 5e-6, 8e-6],
  "claude-opus-5": [5e-6, 2.5e-5, 5e-7, 6.25e-6, 1e-5],
  "claude-sonnet-5-5": [2e-6, 1e-5, 1e-7, 2.5e-6, 4e-6],
  "claude-sonnet-5": [2e-6, 1e-5, 2e-7, 2.5e-6, 4e-6],
  "claude-haiku-5-5": [1e-7, 5e-7, 1e-8, 1.25e-7, 2e-7],
  "gpt-6.2-sol": [2e-6, 1e-5, 1e-7, 2.5e-6],
  "gpt-6.2-astra": [8e-6, 4e-5, 4e-7, 1e-5],
  // No published API rate for this model was found; do not infer one.
  "gpt-6.3-astra": null,
};

let table = null;
// Variant rates T3's table carries per model: requests above the model's input
// size (272k tokens for Codex, 100k for Haiku 5.5), and the "priority" (fast)
// service tier. Same order as the base rates.
let variants = {};
let thresholds = {};
const VARIANTS = { long: (above) => above, priority: () => "_priority", longPriority: (above) => `${above}_priority` };
const DEFAULT_LONG_CONTEXT_TOKENS = 272_000;
const LONG_KEY = /^input_cost_per_token_above_(\d+)k_tokens$/;
export function loadRates(file = join(homedir(), ".t3", "userdata", "usage-model-rates.json")) {
  if (table) return table;
  table = { ...FALLBACK };
  variants = {};
  thresholds = {};
  try {
    const doc = JSON.parse(readFileSync(file, "utf8")).document ?? {};
    for (const [k, v] of Object.entries(doc)) {
      if (k.includes("/") || typeof v.input_cost_per_token !== "number") continue;
      const base = [v.input_cost_per_token, v.output_cost_per_token ?? 0, v.cache_read_input_token_cost ?? 0, v.cache_creation_input_token_cost ?? 0];
      base.push(v.cache_creation_input_token_cost_above_1hr ?? base[3]);
      table[k] = base;
      const rates = {};
      const longK = Math.min(...Object.keys(v).map((key) => Number(LONG_KEY.exec(key)?.[1] ?? Infinity)));
      if (Number.isFinite(longK)) thresholds[k] = longK * 1000;
      const above = `_above_${Number.isFinite(longK) ? longK : 272}k_tokens`;
      for (const [name, suffixOf] of Object.entries(VARIANTS)) {
        const suffix = suffixOf(above);
        const input = v[`input_cost_per_token${suffix}`];
        if (typeof input !== "number") continue;
        const write = v[`cache_creation_input_token_cost${suffix}`];
        rates[name] = [input, v[`output_cost_per_token${suffix}`] ?? base[1], v[`cache_read_input_token_cost${suffix}`] ?? base[2], write ?? base[3],
          v[`cache_creation_input_token_cost_above_1hr${suffix}`] ?? write ?? base[4]];
      }
      if (Object.keys(rates).length) variants[k] = rates;
    }
  } catch {}
  return table;
}

export const priceStatus = (model) => loadRates()[normalizeModel(model)] ? "known" : "unknown";

export const normalizeModel = (m) => String(m ?? "unknown").replace(/\[.*\]$/, "").replace(/-\d{8}$/, "");

// A request whose whole input (new, cached and written to cache) is above this
// size is billed on the model's long tier.
export function longContextTokens(model) {
  loadRates();
  return thresholds[normalizeModel(model)] ?? DEFAULT_LONG_CONTEXT_TOKENS;
}

// `cacheWrite1h`: the part of `cacheWrite` kept for an hour, which costs more.
// `longContext`: one request had more input than longContextTokens(model).
// `priority`: the request ran on the fast service tier. Missing variants fall
// back to the base rate, so models without such tiers are unaffected.
export function priceUsd(model, { input = 0, output = 0, cacheRead = 0, cacheWrite = 0, cacheWrite1h = 0 }, { longContext = false, priority = false } = {}) {
  const name = normalizeModel(model);
  const v = loadRates() && variants[name];
  const key = longContext && priority ? "longPriority" : longContext ? "long" : priority ? "priority" : null;
  const r = (key && v?.[key]) || loadRates()[name];
  if (!r) return 0;
  return input * r[0] + output * r[1] + cacheRead * r[2] + (cacheWrite - cacheWrite1h) * r[3] + cacheWrite1h * (r[4] ?? r[3]);
}

export function resetRatesForTests(rates = null) {
  table = rates;
  variants = {};
  thresholds = {};
}
