import { BadRequestException } from '@nestjs/common';
import { B2ObjectStorageService } from '../../../common/object-storage/b2-object-storage.service';
import sharp from 'sharp';
import * as publicHttp from '../../../telegram/shared/core/public-http-fetch';
import { TelegramManagedPostMediaStorageService } from './telegram-managed-post-media-storage.service';

describe('TelegramManagedPostMediaStorageService', () => {
  it.each([
    { sourceStatus: 200, storageStatus: 200, ready: true },
    { sourceStatus: 403, storageStatus: 200, ready: false },
    { sourceStatus: 200, storageStatus: 403, ready: false },
    { sourceStatus: 200, storageStatus: 200, ready: false, unsupported: true },
  ])(
    'prepares only readable Rich Message photos (%j)',
    async ({ sourceStatus, storageStatus, ready, unsupported }) => {
      const source = 'https://images.example.test/photo.png?download=1';
      const stored =
        'https://storage.example.test/telegram/post-images/photo.png';
      const realPng = await sharp({
        create: { width: 2, height: 2, channels: 3, background: '#ff00ff' },
      })
        .png()
        .toBuffer();
      const headers = { 'content-type': 'image/png' };
      const persistImmutableImages = jest
        .fn()
        .mockResolvedValue({ urls: [stored] });
      const fetch = jest
        .spyOn(publicHttp, 'fetchPublicMedia')
        .mockResolvedValueOnce({
          status: sourceStatus,
          body: unsupported ? Buffer.from('not an image') : realPng,
          headers,
        })
        .mockResolvedValueOnce({
          status: storageStatus,
          body: realPng,
          headers,
        });
      try {
        const service = new TelegramManagedPostMediaStorageService({
          persistImmutableImages,
        } as never);
        const preparation = service.prepareRichPhoto({
          kind: 'PHOTO',
          url: source,
        });
        if (ready) {
          await expect(preparation).resolves.toEqual({
            imageUrls: [stored],
            mediaItems: [{ kind: 'PHOTO', url: stored, mimeType: 'image/png' }],
          });
        } else {
          await expect(preparation).rejects.toThrow('publicly readable image');
        }
        if (sourceStatus === 200 && !unsupported) {
          expect(persistImmutableImages).toHaveBeenCalledWith([
            { bytes: realPng, mimeType: 'image/png' },
          ]);
          expect(fetch).toHaveBeenLastCalledWith(
            new URL(stored),
            expect.objectContaining({ maxRedirects: 0 }),
          );
        } else {
          expect(persistImmutableImages).not.toHaveBeenCalled();
        }
      } finally {
        fetch.mockRestore();
      }
    },
  );

  it('keeps external HTTP image URLs without downloading or storing them', async () => {
    const persistImmutableImages = jest.fn();
    const fetchSpy = jest.spyOn(global, 'fetch');
    const service = new TelegramManagedPostMediaStorageService({
      persistImmutableImages,
    } as unknown as B2ObjectStorageService);

    await expect(
      service.persistImageUrls([
        'https://images.example.test/post.jpg?width=1200',
        'http://cdn.example.test/second.png',
      ]),
    ).resolves.toEqual([
      'https://images.example.test/post.jpg?width=1200',
      'http://cdn.example.test/second.png',
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(persistImmutableImages).not.toHaveBeenCalled();
  });

  it('rejects invalid and non-HTTP image URLs', async () => {
    const service = new TelegramManagedPostMediaStorageService({
      persistImmutableImages: jest.fn(),
    } as unknown as B2ObjectStorageService);

    await expect(
      service.persistImageUrls(['file:///tmp/image.png']),
    ).rejects.toMatchObject({
      response: {
        code: 'TELEGRAM_POST_MEDIA_URL_INVALID',
        message: 'Image 1 must use a valid HTTP or HTTPS URL.',
        params: { index: 1 },
      },
    });
    await expect(
      service.persistImageUrls(['not-a-url']),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects media URLs with credentials, localhost or private literal IPs (SSRF)', async () => {
    const service = new TelegramManagedPostMediaStorageService({
      persistImmutableImages: jest.fn(),
    } as unknown as B2ObjectStorageService);

    for (const url of [
      'http://127.0.0.1:8080/admin.png',
      'http://localhost/a.png',
      'https://169.254.169.254/latest/meta-data',
      'https://user:secret@cdn.example.test/a.png',
      'https://[::1]/a.png',
    ])
      await expect(service.persistImageUrls([url])).rejects.toMatchObject({
        response: { code: 'TELEGRAM_POST_MEDIA_URL_INVALID' },
      });
  });

  it('persists uploaded or Telegram-downloaded image bytes in B2', async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x01]);
    const persistImmutableImages = jest.fn().mockResolvedValue({
      urls: ['https://s3.example.test/telegram/post-images/image.jpg'],
      uploaded: 1,
      reused: 0,
    });
    const service = new TelegramManagedPostMediaStorageService({
      persistImmutableImages,
    } as unknown as B2ObjectStorageService);

    await expect(service.persistImageBytes([{ bytes: jpeg }])).resolves.toEqual(
      ['https://s3.example.test/telegram/post-images/image.jpg'],
    );
    expect(persistImmutableImages).toHaveBeenCalledWith([
      { bytes: jpeg, mimeType: 'image/jpeg' },
    ]);
  });

  it('rejects invalid uploaded image bytes', async () => {
    const service = new TelegramManagedPostMediaStorageService({
      persistImmutableImages: jest.fn(),
    } as unknown as B2ObjectStorageService);

    await expect(
      service.persistImageBytes([{ bytes: Buffer.from('not-an-image') }]),
    ).rejects.toMatchObject({
      response: {
        code: 'TELEGRAM_POST_MEDIA_INVALID',
        message: 'File 1 is not a valid image.',
        params: { index: 1 },
      },
    });
  });

  it('reports image size limits with stable interpolation params', async () => {
    const service = new TelegramManagedPostMediaStorageService({
      persistImmutableImages: jest.fn(),
    } as unknown as B2ObjectStorageService);

    await expect(
      service.persistImageBytes([
        { bytes: Buffer.alloc(10 * 1024 * 1024 + 1) },
      ]),
    ).rejects.toMatchObject({
      response: {
        code: 'TELEGRAM_POST_MEDIA_TOO_LARGE',
        message: 'Image 1 is larger than 10 MB.',
        params: { index: 1, maxMegabytes: 10 },
      },
    });
  });

  it('normalizes uploaded formats such as AVIF to WebP', async () => {
    const avif = await sharp({
      create: {
        width: 2,
        height: 2,
        channels: 3,
        background: '#336699',
      },
    })
      .avif()
      .toBuffer();
    const persistImmutableImages = jest.fn().mockResolvedValue({
      urls: ['https://s3.example.test/telegram/post-images/image.webp'],
      uploaded: 1,
      reused: 0,
    });
    const service = new TelegramManagedPostMediaStorageService({
      persistImmutableImages,
    } as unknown as B2ObjectStorageService);

    await service.persistImageBytes([{ bytes: avif }]);

    expect(persistImmutableImages).toHaveBeenCalledWith([
      expect.objectContaining({ mimeType: 'image/webp' }),
    ]);
  });

  it.each([
    ['VIDEO', 'video/mp4', Buffer.from('0000ftypisom')],
    ['ANIMATION', 'image/gif', Buffer.from('GIF89a-motion')],
  ] as const)(
    'persists %s bytes without image conversion',
    async (kind, mimeType, bytes) => {
      const persistImmutableMedia = jest.fn().mockResolvedValue({
        urls: [
          `https://cdn.test/post.${mimeType === 'image/gif' ? 'gif' : 'mp4'}`,
        ],
        uploaded: 1,
        reused: 0,
      });
      const service = new TelegramManagedPostMediaStorageService({
        persistImmutableMedia,
      } as unknown as B2ObjectStorageService);
      const result = await service.persistMediaBytes({
        bytes,
        kind,
        contentType: mimeType,
      });
      expect(result).toMatchObject({ kind, mimeType });
      expect(persistImmutableMedia).toHaveBeenCalledWith([{ bytes, mimeType }]);
    },
  );

  it('keeps mixed photo/video order and rejects an animation album', () => {
    const service = new TelegramManagedPostMediaStorageService(
      {} as B2ObjectStorageService,
    );
    expect(
      service.persistMediaUrls([
        { kind: 'PHOTO', url: 'https://cdn.test/a.jpg' },
        { kind: 'VIDEO', url: 'https://cdn.test/b.mp4' },
      ]),
    ).toMatchObject({
      mediaItems: [
        { kind: 'PHOTO', url: 'https://cdn.test/a.jpg' },
        { kind: 'VIDEO', url: 'https://cdn.test/b.mp4' },
      ],
      imageUrls: ['https://cdn.test/a.jpg'],
    });
    expect(() =>
      service.persistMediaUrls([
        { kind: 'ANIMATION', url: 'https://cdn.test/a.gif' },
        { kind: 'PHOTO', url: 'https://cdn.test/b.jpg' },
      ]),
    ).toThrow(BadRequestException);
  });
});
