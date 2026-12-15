import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

type ConfigReader = { get<T = string>(name: string): T | undefined };

/** Route prefix under which the local AI-posting stack serves stored media (outside the /api prefix). */
export const LOCAL_OBJECT_STORAGE_ROUTE = '/local-object-storage';

/**
 * Directory for media of the local AI-posting stack (docs/local-ai-posting.md).
 * Enabled only for a local database without a B2 bucket, so a production
 * process can never write or serve media from its own disk.
 */
export function localObjectStorageDirectory(config: ConfigReader) {
  const dir = config.get<string>('LOCAL_OBJECT_STORAGE_DIR')?.trim();
  return config.get<string>('DATABASE_ENV') === 'local' &&
    !config.get<string>('B2_KEY_ID')?.trim() &&
    dir &&
    isAbsolute(dir)
    ? dir
    : null;
}

function insideDirectory(dir: string, key: string) {
  const path = resolve(dir, key);
  const rel = relative(dir, path);
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? path : null;
}

export function persistLocalObject(
  config: ConfigReader,
  key: string,
  bytes: Buffer,
) {
  const dir = localObjectStorageDirectory(config);
  const base = config
    .get<string>('LOCAL_OBJECT_STORAGE_PUBLIC_URL')
    ?.trim()
    .replace(/\/+$/, '');
  if (!dir || !base) return null;
  const path = insideDirectory(dir, key);
  if (!path) throw new Error('LOCAL_OBJECT_STORAGE_KEY_INVALID');
  const uploaded = !existsSync(path);
  if (uploaded) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
  }
  return { url: `${base}/${relative(dir, path)}`, uploaded };
}

/**
 * Bytes of media this stack stored, by its URL (any localhost port, since the
 * API port may change between runs). Null for any other URL, so callers fall
 * back to their normal, public-only download.
 */
export function readLocalObject(config: ConfigReader, value: string) {
  const dir = localObjectStorageDirectory(config);
  if (!dir) return null;
  try {
    const url = new URL(value);
    const prefix = `${LOCAL_OBJECT_STORAGE_ROUTE}/`;
    if (
      !['localhost', '127.0.0.1'].includes(url.hostname) ||
      !url.pathname.startsWith(prefix)
    )
      return null;
    const path = insideDirectory(
      dir,
      decodeURIComponent(url.pathname.slice(prefix.length)),
    );
    return path && existsSync(path) ? readFileSync(path) : null;
  } catch {
    return null;
  }
}
