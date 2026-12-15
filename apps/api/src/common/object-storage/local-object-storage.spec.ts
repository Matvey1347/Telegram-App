import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { B2ObjectStorageService } from './b2-object-storage.service';
import {
  localObjectStorageDirectory,
  persistLocalObject,
  readLocalObject,
} from './local-object-storage';

function service(values: Record<string, string | undefined>) {
  return new B2ObjectStorageService({
    get: (name: string) => values[name],
  } as never);
}

describe('local object storage (local AI-posting stack only)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'local-object-storage-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('writes images to the local directory when B2 is not configured and the database is local', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch');
    const storage = service({
      DATABASE_ENV: 'local',
      LOCAL_OBJECT_STORAGE_DIR: dir,
      LOCAL_OBJECT_STORAGE_PUBLIC_URL:
        'http://localhost:4310/local-object-storage/',
    });
    const bytes = Buffer.from('card');
    const result = await storage.persistImmutableImages([
      { bytes, mimeType: 'image/jpeg' },
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.urls[0]).toMatch(
      /^http:\/\/localhost:4310\/local-object-storage\/telegram\/post-images\/[0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]{64}\.jpg$/,
    );
    const key = result.urls[0].replace(
      'http://localhost:4310/local-object-storage/',
      '',
    );
    expect(readFileSync(join(dir, key))).toEqual(bytes);
    expect(result).toMatchObject({ uploaded: 1, reused: 0 });
    const again = await storage.persistImmutableImages([
      { bytes, mimeType: 'image/jpeg' },
    ]);
    expect(again).toMatchObject({ urls: result.urls, uploaded: 0, reused: 1 });
  });

  it('is never used outside a local database, so production still requires B2', async () => {
    const storage = service({
      DATABASE_ENV: 'production',
      LOCAL_OBJECT_STORAGE_DIR: dir,
      LOCAL_OBJECT_STORAGE_PUBLIC_URL:
        'http://localhost:4310/local-object-storage',
    });
    await expect(
      storage.persistImmutableImages([
        { bytes: Buffer.from('x'), mimeType: 'image/jpeg' },
      ]),
    ).rejects.toThrow('B2 storage configuration is incomplete.');
    expect(localObjectStorageDirectory({ get: () => undefined })).toBeNull();
  });

  it('reads its own media back from disk by URL, so watermarking never fetches localhost over HTTP', () => {
    const config = {
      get: (name: string) =>
        ({
          DATABASE_ENV: 'local',
          LOCAL_OBJECT_STORAGE_DIR: dir,
          LOCAL_OBJECT_STORAGE_PUBLIC_URL:
            'http://localhost:4310/local-object-storage',
        })[name],
    };
    const stored = persistLocalObject(
      config,
      'telegram/post-images/ab/cd/card.jpg',
      Buffer.from('card'),
    );
    expect(readLocalObject(config, stored!.url)).toEqual(Buffer.from('card'));
    // Images stored while the API ran on another port stay readable.
    expect(
      readLocalObject(
        config,
        'http://localhost:4320/local-object-storage/telegram/post-images/ab/cd/card.jpg',
      ),
    ).toEqual(Buffer.from('card'));
    expect(
      readLocalObject(
        config,
        'https://cdn.example.com/telegram/post-images/ab/cd/card.jpg',
      ),
    ).toBeNull();
    expect(
      readLocalObject(
        config,
        'http://localhost:4310/local-object-storage/../secret',
      ),
    ).toBeNull();
    expect(
      readLocalObject(
        config,
        'http://localhost:4310/local-object-storage/telegram/missing.jpg',
      ),
    ).toBeNull();
  });

  it('refuses keys that would leave the storage directory', () => {
    const config = {
      get: (name: string) =>
        ({
          DATABASE_ENV: 'local',
          LOCAL_OBJECT_STORAGE_DIR: dir,
          LOCAL_OBJECT_STORAGE_PUBLIC_URL:
            'http://localhost:4310/local-object-storage',
        })[name],
    };
    expect(() =>
      persistLocalObject(config, '../outside.jpg', Buffer.from('x')),
    ).toThrow('LOCAL_OBJECT_STORAGE_KEY_INVALID');
  });

  it('is disabled while a B2 bucket is configured', () => {
    expect(
      localObjectStorageDirectory({
        get: (name: string) =>
          ({
            DATABASE_ENV: 'local',
            LOCAL_OBJECT_STORAGE_DIR: dir,
            B2_KEY_ID: 'k',
          })[name],
      }),
    ).toBeNull();
  });
});
