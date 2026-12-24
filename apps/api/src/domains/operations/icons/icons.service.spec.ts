import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { IconsService } from './icons.service';

describe('IconsService.uploadImage', () => {
  const service = new IconsService(
    {} as PrismaService,
    {} as WorkspaceService,
    new ConfigService({
      B2_KEY_ID: 'test',
      B2_APP_KEY: 'test',
      B2_BUCKET_NAME: 'icons',
      B2_ENDPOINT: 'https://cdn.invalid',
    }),
  );

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each(['<html>fake</html>', '<svg/>'])(
    'rejects %s labelled as PNG before contacting storage',
    async (content) => {
      const storage = jest
        .spyOn(global, 'fetch')
        .mockRejectedValue(new Error());
      await expect(
        service.uploadImage({
          buffer: Buffer.from(content),
          mimetype: 'image/png',
          originalname: 'icon.png',
        } as Express.Multer.File),
      ).rejects.toThrow(BadRequestException);
      expect(storage).not.toHaveBeenCalled();
    },
  );

  const png = readFileSync(
    join(__dirname, '../../../common/security/__fixtures__/pixel.png'),
  );

  it('rejects a valid signature over 10 MiB even if the declared size is small', async () => {
    const buffer = Buffer.alloc(10 * 1024 * 1024 + 1);
    png.copy(buffer);
    await expect(
      service.uploadImage({ buffer, size: 1 } as Express.Multer.File),
    ).rejects.toThrow('too large');
  });

  it('uses the PNG bytes for the storage headers and URL despite misleading metadata', async () => {
    const storage = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        Response.json({
          apiUrl: 'https://api.invalid',
          accountId: 'test',
          authorizationToken: 'test',
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          buckets: [{ bucketName: 'icons', bucketId: 'bucket' }],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          uploadUrl: 'https://upload.invalid',
          authorizationToken: 'test',
        }),
      )
      .mockResolvedValueOnce(new Response());

    const url = await service.uploadImage({
      buffer: png,
      originalname: 'icon.svg',
      mimetype: 'image/svg+xml',
      size: 1,
    } as Express.Multer.File);

    expect(url).toMatch(/\.png$/);
    const [target, request] = storage.mock.calls.at(-1)!;
    expect(target).toBe('https://upload.invalid');
    expect(request?.headers).toMatchObject({
      'Content-Type': 'image/png',
      'Content-Length': String(png.length),
      'X-Bz-File-Name': encodeURIComponent(new URL(url).pathname.slice(1)),
    });
    expect(request?.body).toEqual(new Uint8Array(png));
  });
});
