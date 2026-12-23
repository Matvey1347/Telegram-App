import { isAbsolute, relative, resolve } from 'node:path';

/** The command writes and deletes data: only a disposable localhost `e2e_*` database. */
export function assertDisposableDatabase(value) {
  let url;
  try { url = new URL(value); } catch { url = null; }
  if (!url || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/^\/e2e_[a-z0-9_]+$/.test(url.pathname)) {
    throw new Error('E2E_DATABASE_URL must target a disposable localhost e2e_* database.');
  }
}

/** The new design is shot with fixtures, but its pictures never belong in this public repository. */
export function assertOutsideRepo(dir, repo) {
  const path = relative(resolve(repo), resolve(dir));
  if (!(path === '..' || path.startsWith('../') || isAbsolute(path))) {
    throw new Error('The screenshot folder must be outside the repository: ' + dir);
  }
}
