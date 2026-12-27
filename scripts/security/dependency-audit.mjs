import { spawnSync } from 'node:child_process';

const severities = ['info', 'low', 'moderate', 'high', 'critical'];
let failed = false;
for (const [label, args] of [['all', []], ['prod', ['--prod']], ['dev', ['--dev']]]) {
  const run = spawnSync('pnpm', ['audit', '--json', ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  let counts;
  try {
    const response = JSON.parse(run.stdout);
    if (run.error || ![0, 1].includes(run.status) || response.error || !response.metadata?.vulnerabilities) throw new Error();
    counts = response.metadata.vulnerabilities;
    if (severities.some((key) => counts[key] !== undefined && (!Number.isInteger(counts[key]) || counts[key] < 0))) throw new Error();
  } catch {
    console.log(`${label}: error fetching or interpreting registry audit`);
    failed = true;
    continue;
  }
  console.log(`${label}: ${severities.map((key) => `${key}: ${counts[key] ?? 0}`).join(', ')}`);
}
if (failed) process.exitCode = 1;
