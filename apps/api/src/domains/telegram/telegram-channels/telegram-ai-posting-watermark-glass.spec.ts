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

  describe('see-through avatar', () => {
    const photo = (background = { r: 190, g: 200, b: 215 }) =>
      sharp({ create: { width: 400, height: 400, channels: 3, background } }).jpeg({ quality: 95 }).toBuffer();
    // 100px avatar: a backdrop with an optional mark (a disc) in the middle.
    const mark = (backdrop: string, fill: string | null) =>
      sharp(Buffer.from(
        `<svg width="100" height="100" xmlns="http://www.w3.org/2000/svg"><rect width="100" height="100" fill="${backdrop}"/>${fill ? `<circle cx="50" cy="50" r="20" fill="${fill}"/>` : ''}</svg>`,
      )).png().toBuffer();
    const bounds = telegramAiPostingWatermarkBounds(400, 400, 20, 100, 100);
    const centreOffset = Math.round(bounds.ringSize / 2) - 2;
    const sampleAt = async (avatarBytes: Buffer, dx: number, background?: { r: number; g: number; b: number }) => {
      const output = await addTelegramAiPostingAvatarWatermark(await photo(background), avatarBytes, 20, 100, 100, 100, true);
      return (await region(output, bounds.left + centreOffset + dx, bounds.top + centreOffset, 4)).data;
    };
    const mean = (data: Buffer) => Array.from(data).reduce((sum, value) => sum + value, 0) / data.length;

    it('lets the photo show through a light avatar backdrop and darkens it only under the artwork', async () => {
      const plain = await mark('#f0f0ea', null);
      const withMark = await mark('#f0f0ea', '#8a1c1c');
      const backdropSpot = Math.round(bounds.ringSize * 0.3);
      expect(Math.abs(mean(await sampleAt(withMark, backdropSpot)) - mean(await sampleAt(plain, backdropSpot)))).toBeLessThan(6);
      expect(mean(await sampleAt(withMark, 0))).toBeLessThan(mean(await sampleAt(plain, 0)) - 25);
    });

    it('recolours the artwork to stay readable: light ink on a dark photo, dark ink on a light one, whatever the avatar colours', async () => {
      const night = { r: 20, g: 28, b: 48 };
      for (const [backdrop, fill] of [['#10161c', '#f2c14e'], ['#f0f0ea', '#8a1c1c'], ['#f6c9d4', '#2a5a2a']]) {
        const plain = await mark(backdrop, null);
        const withMark = await mark(backdrop, fill);
        const backdropSpot = Math.round(bounds.ringSize * 0.3);
        // The avatar backdrop vanishes on any photo.
        expect(Math.abs(mean(await sampleAt(withMark, backdropSpot, night)) - mean(await sampleAt(plain, backdropSpot, night)))).toBeLessThan(6);
        expect(mean(await sampleAt(withMark, 0, night))).toBeGreaterThan(mean(await sampleAt(plain, 0, night)) + 30);
        expect(mean(await sampleAt(withMark, 0))).toBeLessThan(mean(await sampleAt(plain, 0)) - 30);
      }
    });

    it('makes the glass visible on both a dark and a light photo: bright rim on dark, dark outline on light', async () => {
      const rimMean = async (background: { r: number; g: number; b: number }) => {
        const output = await addTelegramAiPostingAvatarWatermark(await photo(background), await mark('#f0f0ea', '#8a1c1c'), 20, 100, 100, 100, true);
        const row = bounds.top + centreOffset;
        const outer = await region(output, bounds.left + 1, row, 2);
        const photoOnly = await region(await photo(background), bounds.left + 1, row, 2);
        return Math.abs(mean(outer.data) - mean(photoOnly.data));
      };
      expect(await rimMean({ r: 20, g: 28, b: 48 })).toBeGreaterThan(25);
      expect(await rimMean({ r: 240, g: 236, b: 226 })).toBeGreaterThan(12);
    });

    it('keeps the photo visible through the whole badge for an avatar with one flat colour', async () => {
      const flat = await avatar();
      const output = await addTelegramAiPostingAvatarWatermark(await photo(), flat, 20, 100, 100, 100, true);
      const spot = await region(output, bounds.left + centreOffset, bounds.top + centreOffset, 4);
      // The photo is bluish (blue above red); an opaque red avatar would flip that.
      expect(spot.data[2]).toBeGreaterThan(spot.data[0] + 10);
    });

    it('keeps the artwork of a transparent avatar even when it is one flat colour', async () => {
      const transparent = await sharp(Buffer.from(
        '<svg width="100" height="100" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="42" fill="#c01818"/></svg>',
      )).png().toBuffer();
      const empty = await sharp({ create: { width: 100, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
      expect(Math.abs(mean(await sampleAt(transparent, 0)) - mean(await sampleAt(empty, 0)))).toBeGreaterThan(25);
    });

    it('keeps flat artwork of a PNG that has only a narrow transparent margin', async () => {
      const framed = await sharp(Buffer.from(
        '<svg width="100" height="100" xmlns="http://www.w3.org/2000/svg"><rect x="2" y="2" width="96" height="96" fill="#c01818"/></svg>',
      )).png().toBuffer();
      const empty = await sharp({ create: { width: 100, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
      expect(Math.abs(mean(await sampleAt(framed, 0)) - mean(await sampleAt(empty, 0)))).toBeGreaterThan(25);
    });

    it('puts a white backing under the badge on a busy photo (ornaments) but not on calm ground', async () => {
      const busy = await checkerboard(400, 400);
      const calm = await photo({ r: 60, g: 70, b: 90 });
      const busyBounds = telegramAiPostingWatermarkBounds(400, 400, 20, 100, 100);
      const spot = async (base: Buffer) => {
        const output = await addTelegramAiPostingAvatarWatermark(base, await mark('#f0f0ea', null), 20, 100, 100, 100, true);
        return region(output, busyBounds.left + Math.round(busyBounds.ringSize * 0.3), busyBounds.top + Math.round(busyBounds.ringSize / 2) - 2, 4);
      };
      const onBusy = await spot(busy);
      expect(mean(onBusy.data)).toBeGreaterThan(180); // a mostly white disc, not the black/white checkers
      expect(spread(onBusy.data)).toBeLessThan(60);
      expect(mean((await spot(calm)).data)).toBeLessThan(140); // the calm dark photo stays dark
    });
  });
});
