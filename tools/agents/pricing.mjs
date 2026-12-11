// Development-only: API-equivalent price of agent tokens, so the owner sees
// each task in dollars as well as in subscription percent. Subscriptions are
// flat-rate; this is what the same tokens would cost on the public API.
// Rates come from T3's local price table when present, else the list below.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// USD per token: input, output, cache read, cache write.
const FALLBACK = {
  "claude-opus-5-5": [4e-6, 2e-5, 2e-7, 5e-6],
  "claude-opus-5": [5e-6, 2.5e-5, 5e-7, 6.25e-6],
  "claude-sonnet-5-5": [2e-6, 1e-5, 1e-7, 2.5e-6],
  "claude-sonnet-5": [2e-6, 1e-5, 2e-7, 2.5e-6],
  "claude-haiku-5-5": [1e-7, 5e-7, 1e-8, 1.25e-7],
  "gpt-6.2-sol": [2e-6, 1e-5, 1e-7, 2.5e-6],
  "gpt-6.2-astra": [8e-6, 4e-5, 4e-7, 1e-5],
};

let table = null;
export function loadRates(file = join(homedir(), ".t3", "userdata", "usage-model-rates.json")) {
  if (table) return table;
  table = { ...FALLBACK };
  try {
    const doc = JSON.parse(readFileSync(file, "utf8")).document ?? {};
    for (const [k, v] of Object.entries(doc)) {
      if (k.includes("/") || k.includes(".") || !v.input_cost_per_token) continue;
      table[k] = [v.input_cost_per_token, v.output_cost_per_token ?? 0, v.cache_read_input_token_cost ?? 0, v.cache_creation_input_token_cost ?? 0];
    }
  } catch {}
  return table;
}

export const normalizeModel = (m) => String(m ?? "unknown").replace(/\[.*\]$/, "").replace(/-\d{8}$/, "");

export function priceUsd(model, { input = 0, output = 0, cacheRead = 0, cacheWrite = 0 }) {
  const r = loadRates()[normalizeModel(model)];
  if (!r) return 0;
  return input * r[0] + output * r[1] + cacheRead * r[2] + cacheWrite * r[3];
}

export function resetRatesForTests(rates = null) {
  table = rates;
}
