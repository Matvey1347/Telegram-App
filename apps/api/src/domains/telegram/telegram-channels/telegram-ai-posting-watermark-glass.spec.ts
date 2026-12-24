import sharp from 'sharp';
import {
  addTelegramAiPostingAvatarWatermark,
  telegramAiPostingWatermarkBounds,
} from './telegram-ai-posting-image-reference';
import {
  normalizeTelegramAiPostingWatermarkLook,
  telegramAiPostingGlassEmblem,
  type TelegramAiPostingWatermarkLook,
} from './telegram-ai-posting-glass-emblem';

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

  describe('round and photo avatars, artwork fit', () => {
    const photo = () =>
      sharp({ create: { width: 400, height: 400, channels: 3, background: { r: 190, g: 200, b: 215 } } }).jpeg({ quality: 95 }).toBuffer();
    const bounds = telegramAiPostingWatermarkBounds(400, 400, 20, 100, 100);
    // A point at 44% of the badge size from its centre: past the old 84% emblem, inside the glass rim.
    const outerSpot = async (avatarBytes: Buffer) => {
      const output = await addTelegramAiPostingAvatarWatermark(await photo(), avatarBytes, 20, 100, 100, 100, true);
      const spot = await sharp(output)
        .extract({ left: bounds.left + Math.round(bounds.ringSize * 0.06), top: bounds.top + Math.round(bounds.ringSize / 2) - 2, width: 4, height: 4 })
        .raw()
        .toBuffer();
      return { r: spot[0], g: spot[1], b: spot[2] };
    };

    it('lays the glass straight over an avatar that is already a round badge, without a second inner frame', async () => {
      // A pale disc with a green frame on a white square; the photo behind is bluish.
      const badge = await sharp(Buffer.from(
        '<svg width="100" height="100" xmlns="http://www.w3.org/2000/svg"><rect width="100" height="100" fill="#ffffff"/><circle cx="50" cy="50" r="46" fill="#e4f0e0" stroke="#2f7a2a" stroke-width="3"/></svg>',
      )).png().toBuffer();
      const spot = await outerSpot(badge);
      expect(spot.g).toBeGreaterThan(spot.b + 5);
    });

    it('fills the whole badge with a photo avatar and keeps its colours instead of washing them out', async () => {
      const cat = await sharp(Buffer.from(
        `<svg width="100" height="100" xmlns="http://www.w3.org/2000/svg"><defs>
          <linearGradient id="bg"><stop offset="0" stop-color="#141414"/><stop offset="1" stop-color="#787878"/></linearGradient>
          <linearGradient id="fur"><stop offset="0" stop-color="#f03c28"/><stop offset="1" stop-color="#f0c828"/></linearGradient>
        </defs><rect width="100" height="100" fill="url(#bg)"/><circle cx="50" cy="50" r="46" fill="url(#fur)"/></svg>`,
      )).jpeg({ quality: 95 }).toBuffer();
      const spot = await outerSpot(cat);
      expect(spot.r).toBeGreaterThan(spot.b + 80);
    });

    it('centres flat artwork inside the badge and never lets the circle cut it', async () => {
      const artwork = await sharp(Buffer.from(
        '<svg width="100" height="100" xmlns="http://www.w3.org/2000/svg"><rect width="100" height="100" fill="#f0f0ea"/><rect x="14" y="14" width="72" height="50" fill="#8a1c1c"/></svg>',
      )).png().toBuffer();
      const size = 120;
      const { data } = await sharp((await telegramAiPostingGlassEmblem(artwork, size, 60)).png).raw().toBuffer({ resolveWithObject: true });
      let minX = size;
      let maxX = -1;
      let minY = size;
      let maxY = -1;
      let reach = 0;
      for (let index = 0; index < size * size; index++) {
        if (data[index * 4 + 3] < 200) continue;
        const x = index % size;
        const y = Math.floor(index / size);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
        reach = Math.max(reach, Math.hypot(x - (size - 1) / 2, y - (size - 1) / 2));
      }
      expect(Math.abs((minX + maxX) / 2 - size / 2)).toBeLessThan(4);
      expect(Math.abs((minY + maxY) / 2 - size / 2)).toBeLessThan(4);
      expect(reach).toBeLessThan(size * 0.47);
      // Not shrunk to a speck either.
      expect(maxX - minX).toBeGreaterThan(size * 0.5);
    });
  });

  describe('watermark look', () => {
    const photo = (background: { r: number; g: number; b: number }) =>
      sharp({ create: { width: 400, height: 400, channels: 3, background } }).jpeg({ quality: 95 }).toBuffer();
    const bounds = telegramAiPostingWatermarkBounds(400, 400, 20, 100, 100);
    const spotAt = async (avatarBytes: Buffer, look: TelegramAiPostingWatermarkLook, fraction: number, background: { r: number; g: number; b: number }) => {
      const output = await addTelegramAiPostingAvatarWatermark(await photo(background), avatarBytes, 20, 100, 100, 100, true, look);
      // fraction: horizontal distance from the badge centre as a share of the badge size.
      const left = bounds.left + Math.round(bounds.ringSize / 2 + fraction * bounds.ringSize) - 2;
      const spot = await sharp(output).extract({ left, top: bounds.top + Math.round(bounds.ringSize / 2) - 2, width: 4, height: 4 }).raw().toBuffer();
      return { r: spot[0], g: spot[1], b: spot[2], mean: Array.from(spot).reduce((sum, value) => sum + value, 0) / spot.length };
    };
    const badge = () => sharp(Buffer.from(
      '<svg width="100" height="100" xmlns="http://www.w3.org/2000/svg"><rect width="100" height="100" fill="#ffffff"/><circle cx="50" cy="50" r="46" fill="#e4f0e0" stroke="#2f7a2a" stroke-width="3"/><circle cx="50" cy="50" r="14" fill="#5cc84a"/></svg>',
    )).png().toBuffer();
    const envelope = () => sharp(Buffer.from(
      '<svg width="100" height="100" xmlns="http://www.w3.org/2000/svg"><rect width="100" height="100" fill="#f06050"/><rect x="20" y="30" width="60" height="40" fill="#333344"/></svg>',
    )).png().toBuffer();
    const cream = { r: 240, g: 236, b: 226 };

    it('normalizes unknown looks to auto', () => {
      expect(normalizeTelegramAiPostingWatermarkLook('light')).toBe('light');
      expect(normalizeTelegramAiPostingWatermarkLook('nonsense')).toBe('auto');
      expect(normalizeTelegramAiPostingWatermarkLook(undefined)).toBe('auto');
    });

    it('light look keeps the artwork light even on a light photo, where auto darkens it', async () => {
      const auto = await spotAt(await envelope(), 'auto', 0, cream);
      const light = await spotAt(await envelope(), 'light', 0, cream);
      expect(light.mean).toBeGreaterThan(auto.mean + 30);
    });

    it('keeps the glass around light artwork bright on a light photo', async () => {
      const spot = await spotAt(await envelope(), 'light', 0.38, cream);
      expect(spot.mean).toBeGreaterThan(225);
    });

    it('glass look etches a round badge avatar into the glass instead of filling the disc', async () => {
      const blue = { r: 190, g: 200, b: 215 };
      expect((await spotAt(await badge(), 'auto', 0.3, blue)).g).toBeGreaterThan((await spotAt(await badge(), 'auto', 0.3, blue)).b);
      const glass = await spotAt(await badge(), 'glass', 0.3, blue);
      expect(glass.b).toBeGreaterThan(glass.g);
    });

    it('glass look keeps the avatar colours on a light photo instead of darkening them', async () => {
      const own = await spotAt(await badge(), 'glass', 0, cream);
      // the centre dot is a bright green (#5cc84a): its hue and its brightness both survive; the darkening path would give ~120
      expect(own.g).toBeGreaterThan(own.r + 60);
      expect(own.g).toBeGreaterThan(150);
    });

    it('shows the photo through the badge avatar', async () => {
      const avatarBytes = await photo({ r: 40, g: 65, b: 45 });
      const dark = await spotAt(avatarBytes, 'badge', 0, { r: 24, g: 24, b: 24 });
      const light = await spotAt(avatarBytes, 'badge', 0, cream);
      expect(light.mean - dark.mean).toBeGreaterThan(20);
    });

    it('keeps the badge rim and faint inner reflection without a bright outer crescent', async () => {
      const background = await photo({ r: 24, g: 24, b: 24 });
      const avatarBytes = await photo({ r: 40, g: 65, b: 45 });
      const output = await addTelegramAiPostingAvatarWatermark(background, avatarBytes, 20, 100, 100, 100, true, 'badge');
      const { data, info } = await region(output, bounds.left, bounds.top, bounds.ringSize);
      const brightnessAt = (x: number, y: number) => {
        const col = Math.round(x * info.width);
        const row = Math.round(y * info.height);
        return data[(row * info.width + col) * info.channels];
      };

      expect(brightnessAt(0.35, 0.12)).toBeLessThan(110);
      const innerReflection = brightnessAt(0.35, 0.21);
      expect(innerReflection).toBeGreaterThan(88);
      expect(innerReflection).toBeLessThan(110);
      expect(brightnessAt(0.5, 0.015)).toBeGreaterThan(150);
    });

    it('badge look fills the disc with the whole avatar', async () => {
      const blue = { r: 190, g: 200, b: 215 };
      const filled = await spotAt(await envelope(), 'badge', 0.38, blue);
      // the avatar backdrop is red and the photo bluish: auto sees through to the photo, badge shows the avatar
      const auto = await spotAt(await envelope(), 'auto', 0.38, blue);
      expect(filled.r).toBeGreaterThan(filled.b + 40);
      expect(auto.r).toBeLessThan(filled.r - 40);
    });
  });
});
