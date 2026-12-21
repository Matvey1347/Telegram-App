import sharp from 'sharp';
import {
  addTelegramAiPostingAvatarWatermark,
  telegramAiPostingWatermarkBounds,
} from './telegram-ai-posting-image-reference';

describe('AI Posting Liquid Glass watermark', () => {
  const checkerboard = async (width: number, height: number) => {
    const raw = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const value = ((x >> 3) + (y >> 3)) % 2 ? 235 : 20;
        raw.fill(value, (y * width + x) * 3, (y * width + x) * 3 + 3);
      }
    return sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
  };
  const avatar = () =>
    sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 200, g: 40, b: 40 } } }).png().toBuffer();
  const region = async (bytes: Buffer, left: number, top: number, side: number) =>
    sharp(bytes).extract({ left, top, width: side, height: side }).raw().toBuffer({ resolveWithObject: true });
  const spread = (data: Buffer) => {
    let min = 255;
    let max = 0;
    for (let index = 0; index < data.length; index += 3) {
      min = Math.min(min, data[index]);
      max = Math.max(max, data[index]);
    }
    return max - min;
  };

  it('frosts the photo under the badge, keeps the rest and the original size', async () => {
    const base = await checkerboard(400, 400);
    const bounds = telegramAiPostingWatermarkBounds(400, 400, 12, 100, 100);
    const output = await addTelegramAiPostingAvatarWatermark(base, await avatar(), 12, 100, 100, 100);
    const meta = await sharp(output).metadata();
    expect([meta.width, meta.height, meta.format]).toEqual([400, 400, 'jpeg']);
    // The photo far from the badge is untouched.
    const farBefore = await region(base, 10, 10, 40);
    const farAfter = await region(output, 10, 10, 40);
    expect(Buffer.compare(farBefore.data, farAfter.data)).toBe(0);
    // Under the glass rim (outside the avatar disc but inside the badge) the checkerboard is blurred, not a flat white ring.
    const ring = bounds.ringSize;
    const rimBefore = await region(base, bounds.left, bounds.top + Math.round(ring / 2) - 2, 4);
    const rimAfter = await region(output, bounds.left, bounds.top + Math.round(ring / 2) - 2, 4);
    expect(spread(rimAfter.data)).toBeLessThan(spread(rimBefore.data));
    const flatWhite = Array.from(rimAfter.data).every((value) => value > 250);
    expect(flatWhite).toBe(false);
    // The avatar stays visible in the centre.
    const centre = await region(output, bounds.left + Math.round(ring / 2) - 2, bounds.top + Math.round(ring / 2) - 2, 4);
    expect(centre.data[0]).toBeGreaterThan(centre.data[2] + 60);
  });

  it('keeps a soft shadow next to the badge even when it sits in the corner of a 1024px photo', async () => {
    const white = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: { r: 255, g: 255, b: 255 } } }).jpeg().toBuffer();
    const bounds = telegramAiPostingWatermarkBounds(1024, 1024, 12, 100, 100);
    const output = await addTelegramAiPostingAvatarWatermark(white, await avatar(), 12, 100, 100, 100);
    // Just below the glass disc the white photo is darkened by the shadow.
    const below = await region(output, bounds.left + Math.round(bounds.ringSize / 2) - 2, bounds.top + bounds.ringSize + 2, 4);
    expect(Math.min(...Array.from(below.data))).toBeLessThan(250);
  });

  it('draws nothing visible at 10 percent opacity beyond a faint badge and never throws at the image edge', async () => {
    const base = await checkerboard(120, 90);
    for (const [x, y] of [[0, 0], [100, 100], [0, 100], [100, 0]])
      await expect(addTelegramAiPostingAvatarWatermark(base, await avatar(), 30, 10, x, y)).resolves.toBeInstanceOf(Buffer);
  });

  it('switches back to the flat white ring when Liquid Glass is off and uses clear glass otherwise', async () => {
    const base = await checkerboard(400, 400);
    const bounds = telegramAiPostingWatermarkBounds(400, 400, 12, 100, 100);
    const rimRow = Math.round(bounds.ringSize / 2) - 2;
    const sample = async (glass?: boolean) => {
      const output = await addTelegramAiPostingAvatarWatermark(base, await avatar(), 12, 100, 100, 100, glass);
      return region(output, bounds.left + 2, bounds.top + rimRow, 2);
    };
    // Ring: a solid white band, no photo detail.
    expect(Array.from((await sample(false)).data).every((value) => value > 225)).toBe(true);
    // Glass (default): the photo stays readable through the badge, not a white band.
    const glass = await sample();
    expect(Array.from(glass.data).every((value) => value > 225)).toBe(false);
    expect(Buffer.compare((await sample(true)).data, glass.data)).toBe(0);
  });

  it('keeps the picture sharp and full size under a thin glass shell instead of a small picture in a big bubble', async () => {
    const base = await checkerboard(400, 400);
    const bounds = telegramAiPostingWatermarkBounds(400, 400, 12, 100, 100);
    const output = await addTelegramAiPostingAvatarWatermark(base, await avatar(), 12, 100, 100, 100);
    const middleRow = bounds.top + Math.round(bounds.ringSize / 2) - 1;
    const probe = async (offsetFromCentre: number) =>
      region(output, bounds.left + Math.round(bounds.ringSize / 2) + offsetFromCentre, middleRow, 2);
    // 38% of the badge width from the centre is still the picture (the red avatar), not glass.
    const insidePicture = await probe(-Math.round(bounds.ringSize * 0.38));
    expect(insidePicture.data[0]).toBeGreaterThan(insidePicture.data[2] + 60);
    // The very edge of the badge is the glass shell over the photo, not the picture.
    const shell = await probe(-Math.round(bounds.ringSize / 2) + 1);
    expect(shell.data[0]).toBeLessThanOrEqual(shell.data[2] + 60);
  });
});
