import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import {
  downloadTelegramPublishImage,
  downloadTelegramPublishMotion,
} from '@api/telegram/shared/mtproto/telegram-mtproto-publish-image';
import {
  fetchPublicMediaResponse,
  PublicFetchError,
} from '@api/telegram/shared/core/public-http-fetch';

jest.mock('@api/telegram/shared/core/public-http-fetch', () => ({
  ...jest.requireActual('@api/telegram/shared/core/public-http-fetch'),
  fetchPublicMediaResponse: jest.fn(),
}));

describe('downloadTelegramPublishImage', () => {
  beforeEach(() => {
    jest.mocked(fetchPublicMediaResponse).mockReset();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('retrieves a public image through the protected-image fallback after HTTP 403', async () => {
    const image = await sharp({
      create: {
        width: 2,
        height: 2,
        channels: 3,
        background: '#336699',
      },
    })
      .webp()
      .toBuffer();
    const fetchSpy = jest
      .mocked(fetchPublicMediaResponse)
      .mockResolvedValueOnce(
        new Response('blocked', {
          status: 403,
          headers: { 'content-type': 'text/html' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(Uint8Array.from(image).buffer, {
          status: 200,
          headers: {
            'content-type': 'image/webp',
            'content-length': String(image.length),
          },
        }),
      );

    const file = await downloadTelegramPublishImage(
      'https://protected.example.test/post.webp',
      0,
    );

    expect(file.name).toBe('telegram-post-1.jpg');
    expect(file.size).toBeGreaterThan(0);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const fallbackRequest = fetchSpy.mock.calls[1]?.[0];
    expect(fallbackRequest).toBeInstanceOf(URL);
    expect((fallbackRequest as URL).toString()).toMatch(
      /^https:\/\/images\.weserv\.nl\/\?url=/,
    );
  });

  it('does not hide a genuine missing-image response behind the fallback', async () => {
    jest.mocked(fetchPublicMediaResponse).mockResolvedValue(
      new Response('missing', {
        status: 404,
        headers: { 'content-type': 'text/plain' },
      }),
    );

    await expect(
      downloadTelegramPublishImage(
        'https://images.example.test/missing.jpg',
        0,
      ),
    ).rejects.toThrow('Could not download image 1 (HTTP 404)');
    expect(fetchPublicMediaResponse).toHaveBeenCalledTimes(1);
  });

  it('rejects a private or loopback image URL with a clear error and no proxy fallback (SSRF)', async () => {
    jest
      .mocked(fetchPublicMediaResponse)
      .mockRejectedValue(new PublicFetchError('HOST_BLOCKED'));

    await expect(
      downloadTelegramPublishImage('https://127.0.0.1/a.png', 0),
    ).rejects.toThrow('Image 1 URL points to a private or non-public address');
    expect(fetchPublicMediaResponse).toHaveBeenCalledTimes(1);
  });

  it('rejects a private video/animation URL with a clear error (SSRF)', async () => {
    jest
      .mocked(fetchPublicMediaResponse)
      .mockRejectedValue(new PublicFetchError('HOST_BLOCKED'));

    await expect(
      downloadTelegramPublishMotion('http://10.0.0.5/v.mp4', 0, 'VIDEO'),
    ).rejects.toThrow('Media 1 URL points to a private or non-public address');
  });

  it('reads media of the local AI-posting stack from disk, not over the network', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'local-media-'));
    mkdirSync(join(dir, 'posts'));
    writeFileSync(
      join(dir, 'posts', 'a.png'),
      await sharp({
        create: { width: 2, height: 2, channels: 3, background: '#112233' },
      })
        .png()
        .toBuffer(),
    );
    const env = { ...process.env };
    process.env.DATABASE_ENV = 'local';
    process.env.LOCAL_OBJECT_STORAGE_DIR = dir;
    delete process.env.B2_KEY_ID;
    try {
      const file = await downloadTelegramPublishImage(
        'http://localhost:4310/local-object-storage/posts/a.png',
        0,
      );
      expect(file.size).toBeGreaterThan(0);
      expect(fetchPublicMediaResponse).not.toHaveBeenCalled();
    } finally {
      process.env = env;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
