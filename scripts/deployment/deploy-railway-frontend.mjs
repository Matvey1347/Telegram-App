import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const services = new Map([
  ['groshly', 'Groshly Web'],
  ['nexeloq', 'Nexeloq Web'],
  ['progress', 'Nexeloq Progress'],
]);
const [target, ref = 'origin/main'] = process.argv.slice(2);
const service = services.get(target);
const project = process.env.RAILWAY_FRONTENDS_PROJECT_ID;
if (!service || !/^[0-9a-f-]{36}$/i.test(project ?? '')) {
  throw new Error('Set RAILWAY_FRONTENDS_PROJECT_ID and specify groshly, nexeloq or progress');
}

const commit = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], {
  encoding: 'utf8',
}).trim();
const temporary = mkdtempSync(join(tmpdir(), 'railway-frontend-'));
try {
  const archive = join(temporary, 'source.tar');
  const source = join(temporary, 'source');
  mkdirSync(source);
  // Railway auto-detects the root API's legacy configuration and Dockerfile.
  // The target web service manages its own build and start settings.
  execFileSync('git', [
    'archive', `--output=${archive}`, commit, '--', '.',
    ':(exclude)Dockerfile', ':(exclude)railway.json', ':(exclude).codex/**',
  ], { stdio: 'inherit' });
  execFileSync('tar', ['-xf', archive, '-C', source], { stdio: 'inherit' });
  execFileSync('npx', [
    '--yes', '@railway/cli', 'up', source, '--path-as-root', '--detach', '--yes',
    '--project', project, '--environment', 'production', '--service', service,
    '--message', `${service} ${commit}`,
  ], { stdio: 'inherit' });
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
