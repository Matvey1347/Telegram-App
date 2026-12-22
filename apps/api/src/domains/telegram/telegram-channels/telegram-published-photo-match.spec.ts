import { publishedPhotoMatches } from './telegram-published-photo-match';
import { postcard } from './testing/postcard-image.fixture';

describe('publishedPhotoMatches', () => {
  it('accepts the same picture as Telegram re-encoded or shrank it', async () => {
    const upload = await postcard({ quality: 95 });
    await expect(publishedPhotoMatches(upload, upload)).resolves.toBe(true);
    for (const live of [
      await postcard({ quality: 87 }),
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
