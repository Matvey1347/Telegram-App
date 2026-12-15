import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';

type ConfigReader = { get<T = string>(name: string): T | undefined };

/** Route prefix under which the local AI-posting stack serves stored media (outside the /api prefix). */
export const LOCAL_OBJECT_STORAGE_ROUTE = '/local-object-storage';

/**
 * Directory for media of the local AI-posting stack (docs/local-ai-posting.md),
 * where no B2 bucket is configured. Only a local database enables it, so a
 * production process can never write media to its own disk.
 */
export function localObjectStorageDirectory(config: ConfigReader) {
  const dir = config.get<string>('LOCAL_OBJECT_STORAGE_DIR')?.trim();
  return config.get<string>('DATABASE_ENV') === 'local' &&
    dir &&
    isAbsolute(dir)
    ? dir
    : null;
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
  const path = join(dir, key);
  const uploaded = !existsSync(path);
  if (uploaded) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
  }
  return { url: `${base}/${key}`, uploaded };
}
