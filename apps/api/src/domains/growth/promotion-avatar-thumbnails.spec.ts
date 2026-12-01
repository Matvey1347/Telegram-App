import sharp from 'sharp';
import {
  promotionAvatarThumbnails,
  promotionAvatarUrl,
} from './promotion-avatar-thumbnails';

describe('promotion list avatars', () => {
  it('resizes one copy of each inline avatar and leaves hosted avatars usable', async () => {
    const bytes = await sharp({
      create: { width: 200, height: 200, channels: 3, background: '#8f3613' },
    })
      .jpeg()
      .toBuffer();
    const avatar = `data:image/jpeg;base64,${bytes.toString('base64')}`;
    const hosted = 'https://example.com/avatar.jpg';
    const thumbnails = await promotionAvatarThumbnails([
      avatar,
      avatar,
      hosted,
    ]);

    expect(thumbnails.size).toBe(1);
    expect(promotionAvatarUrl(thumbnails, hosted)).toBe(hosted);
    const thumbnail = promotionAvatarUrl(thumbnails, avatar);
    expect(thumbnail).toMatch(/^data:image\/webp;base64,/);
    const metadata = await sharp(
      Buffer.from(thumbnail!.split(',')[1], 'base64'),
    ).metadata();
    expect(metadata).toMatchObject({ width: 64, height: 64 });
  });

  it('uses the avatar fallback when the inline image cannot be decoded', async () => {
    const avatar = 'data:image/png;base64,dGVzdA==';
    const thumbnails = await promotionAvatarThumbnails([avatar]);
    expect(promotionAvatarUrl(thumbnails, avatar)).toBeNull();
  });
});
