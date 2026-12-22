import sharp from 'sharp';
import { publishedPhotoMatches } from './telegram-published-photo-match';
import { postcard } from './__fixtures__/postcard-image.fixture';

const stripes = (vertical: boolean, period: number, low = 0, high = 255) => {
  const side = 800;
  const data = Buffer.alloc(side * side * 3);
  for (let y = 0; y < side; y += 1)
    for (let x = 0; x < side; x += 1)
      data.fill(
        (vertical ? x : y) % period < period / 2 ? low : high,
        (y * side + x) * 3,
        (y * side + x + 1) * 3,
      );
  return sharp(data, { raw: { width: side, height: side, channels: 3 } });
};

describe('publishedPhotoMatches', () => {
  it.each([
    [2, 0, 255],
    [4, 0, 255],
    [8, 0, 255],
    [8, 104, 152],
  ])(
    'rejects stripes turned sideways, whose differences cancel out (%i px, %i-%i)',
    async (period, low, high) => {
      const upload = await stripes(false, period, low, high).png().toBuffer();
      const encode = (vertical: boolean) =>
        stripes(vertical, period, low, high).jpeg({ quality: 87 }).toBuffer();
      await expect(
        publishedPhotoMatches(upload, await encode(true)),
      ).resolves.toBe(false);
      await expect(
        publishedPhotoMatches(upload, await encode(false)),
      ).resolves.toBe(true);
    },
  );

  it('accepts the same picture as Telegram re-encoded or shrank it', async () => {
    const upload = await postcard({ quality: 95 });
    await expect(publishedPhotoMatches(upload, upload)).resolves.toBe(true);
    for (const live of [
      await postcard({ quality: 87 }),
      await postcard({ quality: 75 }),
      await postcard({ quality: 87, width: 800 }),
    ])
      await expect(publishedPhotoMatches(upload, live)).resolves.toBe(true);
  });

  it.each([
    ['another picture', () => postcard({ background: '#fff' })],
    ['a small coloured edit', () => postcard({ badge: true })],
    ['a thumbnail', () => postcard({ width: 320 })],
    ['a larger picture than the upload', () => postcard({ width: 1200 })],
    ['unreadable bytes', async () => Buffer.from('not an image')],
    ['no bytes', async () => Buffer.alloc(0)],
  ])('rejects %s', async (_name, live) => {
    await expect(
      publishedPhotoMatches(await postcard({ quality: 95 }), await live()),
    ).resolves.toBe(false);
  });
});
