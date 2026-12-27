import { spawnSync } from 'node:child_process';

const severities = ['info', 'low', 'moderate', 'high', 'critical'];
let failed = false;
for (const [label, args] of [['all', []], ['prod', ['--prod']], ['dev', ['--dev']]]) {
  const run = spawnSync('pnpm', ['audit', '--json', ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 120_000 });
  let counts;
  try {
    const response = JSON.parse(run.stdout);
    if (run.error || ![0, 1].includes(run.status) || response.error || !response.metadata?.vulnerabilities || !response.advisories || typeof response.advisories !== 'object' || Array.isArray(response.advisories)) throw new Error();
    counts = response.metadata.vulnerabilities;
    if (severities.some((key) => !Number.isInteger(counts[key]) || counts[key] < 0)) throw new Error();
  } catch {
    console.log(`${label}: error fetching or interpreting registry audit`);
    failed = true;
    continue;
  }
  console.log(`${label}: ${severities.map((key) => `${key}: ${counts[key]}`).join(', ')}`);
}
if (failed) process.exitCode = 1;
