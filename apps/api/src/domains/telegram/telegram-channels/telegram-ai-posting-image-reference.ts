import sharp from 'sharp';
import {
  TELEGRAM_AI_POSTING_MAX_MEDIA_REFERENCES,
  TELEGRAM_AI_POSTING_MAX_REFERENCE_IMAGE_BYTES,
} from '@telegram-system/shared';

export type TelegramAiPostingReferences = {
  image: Buffer | null;
  failed: boolean;
  grid?: { columns: number; tileSize: number; count: number };
};

export async function createTelegramAiPostingReferenceSheet(
  urls: string[],
  download: (url: string) => Promise<Buffer>,
) {
  return (await prepareTelegramAiPostingReferences(urls, download)).image;
}

export async function prepareTelegramAiPostingReferences(
  urls: string[],
  download: (url: string) => Promise<Buffer>,
): Promise<TelegramAiPostingReferences> {
  const selected = urls.slice(0, TELEGRAM_AI_POSTING_MAX_MEDIA_REFERENCES);
  if (!selected.length) return { image: null, failed: false };
  const columns = selected.length === 1 ? 1 : selected.length <= 4 ? 2 : 3;
  const tileSize = columns === 1 ? 1024 : 512;
  const canvasSize = tileSize * columns;
  const results = await Promise.allSettled(
    selected.map(async (url) => {
      const bytes = await download(url);
      if (!bytes.length || bytes.length > TELEGRAM_AI_POSTING_MAX_REFERENCE_IMAGE_BYTES)
        throw new Error('AI_POSTING_IMAGE_REFERENCE_INVALID');
      return sharp(bytes, { limitInputPixels: 40_000_000 })
        .rotate()
        .resize(tileSize, tileSize, { fit: 'contain', background: '#f4f4f4' })
        .jpeg({ quality: 85, mozjpeg: true })
        .toBuffer();
    }),
  );
  const tiles = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
  if (!tiles.length) throw new Error('AI_POSTING_IMAGE_REFERENCE_INVALID');
  const composites = tiles.map((input, index) => ({
    input,
    left: (index % columns) * tileSize,
    top: Math.floor(index / columns) * tileSize,
  }));
  const image = await sharp({
    create: {
      width: canvasSize,
      height: canvasSize,
      channels: 3,
      background: { r: 238, g: 238, b: 238 },
    },
  })
    .composite(composites)
    .jpeg({ quality: 78, mozjpeg: true })
    .toBuffer();
  return { image, failed: false, grid: { columns, tileSize, count: tiles.length } };
}

export async function extractTelegramAiPostingReference(
  image: Buffer,
  grid: TelegramAiPostingReferences['grid'],
  index: unknown,
): Promise<Buffer | null> {
  if (!grid || typeof index !== 'number' || !Number.isInteger(index) || index < 1 || index > grid.count)
    return null;
  const { columns, tileSize } = grid;
  return sharp(image).extract({
    left: ((index - 1) % columns) * tileSize,
    top: Math.floor((index - 1) / columns) * tileSize,
    width: tileSize,
    height: tileSize,
  }).trim({ background: '#f4f4f4', threshold: 8 }).jpeg({ quality: 92 }).toBuffer();
}

export async function createTelegramAiPostingSearchReviewSheet(
  reference: Buffer | null,
  candidates: Buffer[],
  grid?: TelegramAiPostingReferences['grid'],
  letteringReview = false,
) {
  const tileSize = letteringReview ? 600 : 320;
  const width = tileSize * (letteringReview ? candidates.length : 3);
  const labelHeight = 32;
  const stripHeight = candidates.length ? tileSize + labelHeight : 0;
  const label = (value: string, labelWidth: number) => Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${labelWidth}" height="${labelHeight}"><rect width="100%" height="100%" fill="#222"/><text x="12" y="22" font-family="sans-serif" font-size="17" fill="#fff">${value}</text></svg>`,
  );
  const panels = (await Promise.all(candidates.map(async (bytes, index) => {
    const left = index * tileSize;
    return [
      { input: label(`CANDIDATE ${index + 1}`, tileSize), top: 0, left },
      {
        input: await sharp(bytes).rotate().resize(tileSize, tileSize, {
          fit: 'contain', background: '#e5e5e5',
        }).jpeg().toBuffer(),
        top: labelHeight,
        left,
      },
    ];
  }))).flat();
  if (reference) {
    panels.push({ input: label('REFERENCES - NOT CANDIDATES', width), top: stripHeight, left: 0 });
    panels.push({
      input: await sharp(reference).resize(width, width, { fit: 'contain', background: '#f4f4f4' }).jpeg().toBuffer(),
      top: stripHeight + labelHeight,
      left: 0,
    });
    if (grid) {
      const referenceTileSize = width / grid.columns;
      for (let index = 0; index < grid.count; index += 1) {
        panels.push({
          input: label(`REF ${index + 1}`, 75),
          top: stripHeight + labelHeight + Math.floor(index / grid.columns) * referenceTileSize,
          left: (index % grid.columns) * referenceTileSize,
        });
      }
    }
  }
  return sharp({
    create: { width, height: stripHeight + (reference ? width + labelHeight : 0), channels: 3, background: '#e5e5e5' },
  }).composite(panels).jpeg({ quality: 83 }).toBuffer();
}

export function telegramAiPostingWatermarkBounds(
  width: number,
  height: number,
  sizePercent = 12,
  xPercent = 100,
  yPercent = 100,
) {
  const size = Math.max(32, Math.round(Math.min(width, height) * Math.min(30, Math.max(5, sizePercent)) / 100));
  const ringSize = size + 8;
  const margin = Math.max(20, Math.round(size * 0.16));
  const position = (dimension: number, percent: number) =>
    Math.min(margin, Math.max(0, dimension - ringSize)) +
    Math.round(Math.max(0, dimension - ringSize - 2 * margin) *
      (Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 100) / 100);
  const left = position(width, xPercent);
  const top = position(height, yPercent);
  return { size, ringSize, left, top };
}

/** The previous flat look: the round avatar inside a white ring. Kept for channels that switch Liquid Glass off. */
async function addTelegramAiPostingRingWatermark(
  imageBytes: Buffer,
  avatarBytes: Buffer,
  sizePercent = 12,
  opacityPercent = 100,
  xPercent = 100,
  yPercent = 100,
) {
  const metadata = await sharp(imageBytes).metadata();
  const width = metadata.width ?? 1024;
  const height = metadata.height ?? 1024;
  const { size, ringSize, left, top } = telegramAiPostingWatermarkBounds(width, height, sizePercent, xPercent, yPercent);
  const opacity = Math.min(100, Math.max(10, opacityPercent)) / 100;
  const avatar = await sharp(avatarBytes, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize(size, size, { fit: 'cover' })
    .png()
    .toBuffer();
  const mask = Buffer.from(
    `<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="white"/></svg>`,
  );
  const roundAvatar = await sharp(avatar)
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer();
  const ring = Buffer.from(
    `<svg width="${ringSize}" height="${ringSize}" xmlns="http://www.w3.org/2000/svg"><circle cx="${ringSize / 2}" cy="${ringSize / 2}" r="${size / 2 + 3}" fill="white" fill-opacity="${opacity}"/></svg>`,
  );
  const opacityMask = Buffer.from(
    `<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="white" fill-opacity="${opacity}"/></svg>`,
  );
  const fadedAvatar = await sharp(roundAvatar)
    .composite([{ input: opacityMask, blend: 'dest-in' }])
    .png()
    .toBuffer();
  return sharp(imageBytes)
    .composite([
      { input: ring, left, top },
      { input: fadedAvatar, left: left + 4, top: top + 4 },
    ])
    .jpeg({ quality: 90, mozjpeg: true })
    .toBuffer();
}

/**
 * Makes the channel avatar look like it is etched into the glass: the photo shows through the avatar's backdrop and only
 * the artwork darkens (light backdrop, multiply) or glows (dark backdrop, screen) over the lens. An avatar that already
 * has a transparent backdrop is laid on as is.
 */
async function seeThroughAvatar(avatarBytes: Buffer, side: number): Promise<{ image: Buffer; blend: 'over' | 'multiply' | 'screen' }> {
  const resized = sharp(avatarBytes, { limitInputPixels: 40_000_000 }).rotate().resize(side, side, { fit: 'cover' });
  const { data, info } = await resized.clone().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const band = Math.max(2, Math.round(side * 0.05));
  let transparent = 0;
  let edgeCount = 0;
  const backdrop = [0, 0, 0];
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const alpha = data[(y * info.width + x) * 4 + 3];
      if (alpha < 200) transparent += 1;
      if (x >= band && y >= band && x < info.width - band && y < info.height - band) continue;
      const at = (y * info.width + x) * 4;
      for (let channel = 0; channel < 3; channel++) backdrop[channel] += data[at + channel];
      edgeCount += 1;
    }
  }
  if (transparent > info.width * info.height * 0.1) {
    return { image: await resized.clone().ensureAlpha().png().toBuffer(), blend: 'over' };
  }
  const mean = backdrop.map((value) => value / Math.max(1, edgeCount));
  const luminance = 0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2];
  const flat = resized.clone().removeAlpha();
  if (luminance >= 110) {
    // Light backdrop: scale it to white so the photo passes through untinted, keep the artwork's darker tones.
    return { image: await flat.linear(mean.map((value) => 255 / Math.max(40, value)), [0, 0, 0]).png().toBuffer(), blend: 'multiply' };
  }
  // Dark backdrop: drop it to black so only the bright artwork glows over the photo.
  const gain = 255 / Math.max(60, 255 - luminance);
  return { image: await flat.linear([gain, gain, gain], mean.map((value) => -value * gain)).png().toBuffer(), blend: 'screen' };
}

/**
 * Liquid Glass watermark in the iOS style: a clear glass shell (the photo under the rim stays sharp, slightly lensed)
 * with the avatar blended into the glass (see seeThroughAvatar): the dome highlight, the rim light and the inner edge shade
 * are drawn over the picture, not behind it.
 */
async function addTelegramAiPostingGlassWatermark(
  imageBytes: Buffer,
  avatarBytes: Buffer,
  sizePercent: number,
  opacityPercent: number,
  xPercent: number,
  yPercent: number,
) {
  const metadata = await sharp(imageBytes).metadata();
  const width = metadata.width ?? 1024;
  const height = metadata.height ?? 1024;
  const { size, ringSize, left, top } = telegramAiPostingWatermarkBounds(width, height, sizePercent, xPercent, yPercent);
  const glassSize = Math.max(1, Math.min(ringSize, width - left, height - top));
  const opacity = Math.min(100, Math.max(10, opacityPercent)) / 100;
  // A thin glass shell; the avatar sits under it and is blended into the lens, not pasted on top of it.
  const avatarSize = Math.max(1, Math.round(glassSize * 0.92));
  const inset = Math.round((glassSize - avatarSize) / 2);
  const radius = glassSize / 2;
  const circle = (diameter: number) => Buffer.from(
    `<svg width="${diameter}" height="${diameter}" xmlns="http://www.w3.org/2000/svg"><circle cx="${diameter / 2}" cy="${diameter / 2}" r="${diameter / 2}" fill="white"/></svg>`,
  );
  const seeThrough = await seeThroughAvatar(avatarBytes, avatarSize);
  const roundAvatar = await sharp(seeThrough.image).composite([{ input: circle(avatarSize), blend: 'dest-in' }]).png().toBuffer();
  // Lens: take the central 80% of the area under the badge and stretch it over the whole disc.
  const lensSide = Math.max(1, Math.round(glassSize * 0.8));
  const lensOffset = Math.floor((glassSize - lensSide) / 2);
  const lens = await sharp(
    await sharp(imageBytes)
      .extract({ left: left + lensOffset, top: top + lensOffset, width: lensSide, height: lensSide })
      .resize(glassSize, glassSize, { kernel: 'cubic' })
      .modulate({ brightness: 1.07, saturation: 1.3 })
      .png()
      .toBuffer(),
  ).composite([{ input: circle(glassSize), blend: 'dest-in' }]).png().toBuffer();
  const overlay = Buffer.from(
    `<svg width="${glassSize}" height="${glassSize}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="tint" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="white" stop-opacity="0.3"/><stop offset="0.5" stop-color="white" stop-opacity="0.03"/>
          <stop offset="1" stop-color="white" stop-opacity="0.2"/>
        </linearGradient>
        <linearGradient id="rim" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="white" stop-opacity="1"/><stop offset="0.3" stop-color="white" stop-opacity="0.35"/>
          <stop offset="0.7" stop-color="white" stop-opacity="0.35"/><stop offset="1" stop-color="white" stop-opacity="0.95"/>
        </linearGradient>
        <radialGradient id="edge" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0.8" stop-color="black" stop-opacity="0"/><stop offset="1" stop-color="black" stop-opacity="0.22"/>
        </radialGradient>
        <radialGradient id="glow" cx="0.72" cy="0.78" r="0.45">
          <stop offset="0" stop-color="white" stop-opacity="0.35"/><stop offset="1" stop-color="white" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <circle cx="${radius}" cy="${radius}" r="${radius}" fill="url(#edge)"/>
      <circle cx="${radius}" cy="${radius}" r="${radius}" fill="url(#tint)"/>
      <circle cx="${radius}" cy="${radius}" r="${radius}" fill="url(#glow)"/>
      <circle cx="${radius}" cy="${radius}" r="${radius - 1}" fill="none" stroke="url(#rim)" stroke-width="${Math.max(2, glassSize / 40)}"/>
      <circle cx="${radius}" cy="${radius}" r="${radius - Math.max(3, glassSize / 18)}" fill="none" stroke="white" stroke-opacity="0.18" stroke-width="1"/>
      <path d="M ${radius * 0.3} ${radius * 0.52} A ${radius * 0.82} ${radius * 0.82} 0 0 1 ${radius * 0.98} ${radius * 0.17}" fill="none" stroke="white" stroke-opacity="0.9" stroke-width="${Math.max(1.4, glassSize / 34)}" stroke-linecap="round"/>
      <path d="M ${radius - avatarSize * 0.34} ${radius - avatarSize * 0.18} A ${avatarSize * 0.38} ${avatarSize * 0.38} 0 0 1 ${radius + avatarSize * 0.05} ${radius - avatarSize * 0.36}" fill="none" stroke="white" stroke-opacity="0.55" stroke-width="${Math.max(1.2, glassSize / 45)}" stroke-linecap="round"/>
    </svg>`,
  );
  const glass = await sharp(lens)
    .composite([
      { input: roundAvatar, left: inset, top: inset, blend: seeThrough.blend },
      { input: overlay },
      { input: Buffer.from(`<svg width="${glassSize}" height="${glassSize}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="white" fill-opacity="${opacity}"/></svg>`), blend: 'dest-in' },
    ])
    .png()
    .toBuffer();
  const layers: sharp.OverlayOptions[] = [];
  // Soft drop shadow, cropped to the photo so it still shows when the badge sits near an edge.
  const pad = Math.round(glassSize * 0.18);
  const shadowSide = glassSize + 2 * pad;
  const destLeft = Math.max(0, left - pad);
  const destTop = Math.max(0, top - pad);
  const cropLeft = destLeft - (left - pad);
  const cropTop = destTop - (top - pad);
  const cropWidth = Math.min(shadowSide - cropLeft, width - destLeft);
  const cropHeight = Math.min(shadowSide - cropTop, height - destTop);
  if (cropWidth > 0 && cropHeight > 0) {
    const shadow = await sharp(Buffer.from(
      `<svg width="${shadowSide}" height="${shadowSide}" xmlns="http://www.w3.org/2000/svg"><circle cx="${radius + pad}" cy="${radius + pad + pad * 0.25}" r="${radius}" fill="black" fill-opacity="${0.28 * opacity}"/></svg>`,
    )).blur(Math.max(1, pad / 2)).png().toBuffer();
    layers.push({
      input: await sharp(shadow).extract({ left: cropLeft, top: cropTop, width: cropWidth, height: cropHeight }).png().toBuffer(),
      left: destLeft,
      top: destTop,
    });
  }
  layers.push({ input: glass, left, top });
  void size;
  return sharp(imageBytes).composite(layers).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
}

export function addTelegramAiPostingAvatarWatermark(
  imageBytes: Buffer,
  avatarBytes: Buffer,
  sizePercent = 12,
  opacityPercent = 100,
  xPercent = 100,
  yPercent = 100,
  glass = true,
) {
  return glass
    ? addTelegramAiPostingGlassWatermark(imageBytes, avatarBytes, sizePercent, opacityPercent, xPercent, yPercent)
    : addTelegramAiPostingRingWatermark(imageBytes, avatarBytes, sizePercent, opacityPercent, xPercent, yPercent);
}
