/**
 * Runs every scenario in ./scenarios (or those named in argv) sequentially.
 * A scenario exports { name, run(ctx) }; the runner opens/cleans its workspace.
 * Exit code 1 on the first failing scenario summary (all still run).
 */
const { readdirSync } = require('node:fs');
const { join } = require('node:path');
const { openScenario } = require('./lib/harness.cjs');
const { errorSummary } = require('./lib/error-summary.cjs');

async function main() {
  const dir = join(__dirname, 'scenarios');
  const only = process.argv.slice(2);
  const files = readdirSync(dir).filter((f) => f.endsWith('.cjs') && (!only.length || only.some((n) => f.includes(n)))).sort();
  if (!files.length) throw new Error('No scenarios matched');
  const results = [];
  for (const file of files) {
    const scenario = require(join(dir, file));
    const started = Date.now();
    let ctx, outcome = { name: scenario.name, status: 'PASS' };
    try {
      ctx = await openScenario(scenario.slug, scenario.fixtures);
      await scenario.run(ctx);
    } catch (error) {
      outcome = { name: scenario.name, status: 'FAIL', message: errorSummary(error) };
      if (process.env.E2E_DEBUG && ctx) console.error((await ctx.page.locator('body').innerText().catch(() => '')).slice(-3000));
    }
    try { await ctx?.cleanup(); } catch (error) { outcome = { ...outcome, status: 'FAIL', cleanup: errorSummary(error) }; }
    results.push({ ...outcome, seconds: Math.round((Date.now() - started) / 1000) });
  }
  console.log(JSON.stringify({ status: results.every((r) => r.status === 'PASS') ? 'PASS' : 'FAIL', results }, null, 2));
  process.exitCode = results.every((r) => r.status === 'PASS') ? 0 : 1;
}
main().catch((error) => { console.error(errorSummary(error)); process.exitCode = 1; });
