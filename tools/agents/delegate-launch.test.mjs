// Runs the real router against a stand-in t3 CLI and an empty home: nothing
// here can start an agent or touch the machine's own dispatcher state (9981).
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROUTER = fileURLToPath(new URL("./delegate.mjs", import.meta.url));
const CATALOG = ["gpt-6-luna", "claude-haiku-5-5", "gpt-6.1-terra"];

function route({ catalog = CATALOG, base, parallel = false, config = { codexPlusOpen: true }, providers = { codex_x: { driver: "codex", enabled: true }, claudeAgent: { driver: "claudeAgent", enabled: true } } } = {}) {
  const home = mkdtempSync(join(tmpdir(), "delegate-launch-"));
  const state = join(home, "state");
  const calls = join(home, "calls");
  mkdirSync(join(home, ".t3", "userdata"), { recursive: true });
  mkdirSync(state);
  writeFileSync(calls, "");
  writeFileSync(join(state, "config.json"), JSON.stringify(config));
  // A held lock keeps the detached graph refresh from doing any work.
  writeFileSync(join(state, "graph-refresh.lock"), "test");
  writeFileSync(join(home, ".t3", "userdata", "settings.json"), JSON.stringify({ providerInstances: providers }));
  const t3 = join(home, "t3");
  writeFileSync(t3, `#!${process.execPath}
const a = process.argv.slice(2);
if (a[0] === "--version") process.exit(0);
if (a[1] === "show") { console.log(JSON.stringify({ thread: { status: "completed" } })); process.exit(0); }
const model = a[a.indexOf("--model") + 1];
require("fs").appendFileSync(${JSON.stringify(calls)}, model + "\\n");
if (!${JSON.stringify(catalog)}.includes(model)) { console.error("Model " + model + " is not advertised by provider " + a[a.indexOf("--provider") + 1] + ". Advertised models: x"); process.exit(1); }
console.log(JSON.stringify({ threadId: "mcp:test" }));
`, { mode: 0o755 });
  const args = [ROUTER, "run", "--tier", "quick", "--kind", "backend", "--title", "R1", "--no-report"];
  if (base) { writeFileSync(join(home, "base.json"), JSON.stringify(base)); args.push("--usage-base", join(home, "base.json")); }
  const command = [...args, "text"];
  const launcher = `const {spawn} = require("node:child_process"); const args = JSON.parse(process.argv[1]);
Promise.all([1, 2].map(() => new Promise(resolve => { const p = spawn(process.execPath, args); let out = "";
p.stdout.on("data", chunk => out += chunk); p.on("close", status => resolve({status, out})); })))
.then(results => console.log(JSON.stringify(results)));`;
  const res = spawnSync(process.execPath, parallel ? ["-e", launcher, JSON.stringify(command)] : command, {
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: home, T3CODE_CLI_PATH: t3, T3CODE_HOME: join(home, ".t3"), NEXELOQ_AGENT_LIMITS: join(state, "limits.json"), NEXELOQ_AGENT_STATE: state, NEXELOQ_NO_SITE_REFRESH: "1" },
  });
  return { ...res, models: readFileSync(calls, "utf8").trim().split("\n") };
}

const base = { at: new Date().toISOString(), perTask: {}, codexAccounts: {} };

test("a quick task starts on the Luna model T3 offers", () => {
  const res = route({ base });
  assert.deepEqual(res.models, ["gpt-6-luna"]);
  assert.equal(res.status, 0);
  assert.equal(JSON.parse(res.stdout).threadId, "mcp:test");
});

test("a model missing from the T3 catalog moves on to the next candidate", () => {
  const res = route({ base, catalog: ["claude-haiku-5-5"] });
  assert.deepEqual(res.models, ["gpt-6-luna", "claude-haiku-5-5"]);
  assert.equal(res.status, 0);
});

test("when T3 rejects every model the router says so instead of blaming limits", () => {
  const res = route({ base, catalog: [] });
  assert.equal(res.status, 1);
  assert.match(JSON.parse(res.stdout).error, /not advertised by provider/);
  assert.doesNotMatch(res.stderr, /out of usage/);
});

test("the router does not start either protected account without verified quotas, even via an alias", () => {
  const identities = { codex_2: "d8b71154-7cd1-4bf7-8975-0e7b7dab0f46", codex_4: "ad6ed4dc-edbf-4d62-8ac1-37ff9dfd0f70" };
  for (const [id, identity] of Object.entries(identities)) {
    for (const instance of [id, "alias"]) {
      const res = route({ base, providers: { [instance]: { driver: "codex", enabled: true }, claudeAgent: { driver: "claudeAgent", enabled: true } },
        config: { codexPlusOpen: true, codexInstanceAccounts: { [instance]: identity } } });
      assert.equal(JSON.parse(res.stdout).provider, "claudeAgent", `${id} through ${instance}`);
      assert.deepEqual(res.models, ["claude-haiku-5-5"]);
    }
  }
});

test("parallel router invocations cannot select a protected account", () => {
  const res = route({ base, parallel: true, providers: { codex_2: { driver: "codex", enabled: true }, claudeAgent: { driver: "claudeAgent", enabled: true } },
    config: { codexPlusOpen: true } });
  const results = JSON.parse(res.stdout);
  assert.deepEqual(results.map(r => [r.status, JSON.parse(r.out).provider]), [[0, "claudeAgent"], [0, "claudeAgent"]]);
  assert.deepEqual(res.models, ["claude-haiku-5-5", "claude-haiku-5-5"]);
});
