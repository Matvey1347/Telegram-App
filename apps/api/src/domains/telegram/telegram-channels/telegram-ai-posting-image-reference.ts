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

/**
 * Liquid Glass watermark: a frosted disc (the photo under it blurred and lifted),
 * a diagonal glass sheen, a bright specular rim, a soft drop shadow, and the round avatar on top.
 */
export async function addTelegramAiPostingAvatarWatermark(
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
  const glassSize = Math.min(ringSize, width - left, height - top);
  const opacity = Math.min(100, Math.max(10, opacityPercent)) / 100;
  // The avatar sits inside a visibly frosted rim.
  const avatarSize = Math.round(glassSize * 0.74);
  const inset = Math.round((glassSize - avatarSize) / 2);
  const radius = glassSize / 2;
  const circle = (diameter: number) => Buffer.from(
    `<svg width="${diameter}" height="${diameter}" xmlns="http://www.w3.org/2000/svg"><circle cx="${diameter / 2}" cy="${diameter / 2}" r="${diameter / 2}" fill="white"/></svg>`,
  );
  const roundAvatar = await sharp(
    await sharp(avatarBytes, { limitInputPixels: 40_000_000 }).rotate().resize(avatarSize, avatarSize, { fit: 'cover' }).png().toBuffer(),
  ).composite([{ input: circle(avatarSize), blend: 'dest-in' }]).png().toBuffer();
  const frosted = await sharp(
    await sharp(imageBytes)
      .extract({ left, top, width: glassSize, height: glassSize })
      .blur(Math.max(2, glassSize / 14))
      .modulate({ brightness: 1.12, saturation: 1.35 })
      .png()
      .toBuffer(),
  ).composite([{ input: circle(glassSize), blend: 'dest-in' }]).png().toBuffer();
  const sheen = Buffer.from(
    `<svg width="${glassSize}" height="${glassSize}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="sheen" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="white" stop-opacity="0.5"/><stop offset="0.45" stop-color="white" stop-opacity="0.1"/>
          <stop offset="0.55" stop-color="white" stop-opacity="0.04"/><stop offset="1" stop-color="white" stop-opacity="0.3"/>
        </linearGradient>
        <linearGradient id="rim" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="white" stop-opacity="0.95"/><stop offset="0.5" stop-color="white" stop-opacity="0.25"/>
          <stop offset="1" stop-color="white" stop-opacity="0.7"/>
        </linearGradient>
      </defs>
      <circle cx="${radius}" cy="${radius}" r="${radius}" fill="url(#sheen)"/>
      <circle cx="${radius}" cy="${radius}" r="${radius - 0.8}" fill="none" stroke="url(#rim)" stroke-width="1.6"/>
      <path d="M ${radius * 0.34} ${radius * 0.5} A ${radius * 0.8} ${radius * 0.8} 0 0 1 ${radius * 0.95} ${radius * 0.2}" fill="none" stroke="white" stroke-opacity="0.75" stroke-width="${Math.max(1.2, glassSize / 40)}" stroke-linecap="round"/>
    </svg>`,
  );
  const glass = await sharp(frosted)
    .composite([
      { input: sheen },
      { input: roundAvatar, left: inset, top: inset },
      { input: Buffer.from(`<svg width="${glassSize}" height="${glassSize}" xmlns="http://www.w3.org/2000/svg"><circle cx="${radius}" cy="${radius}" r="${avatarSize / 2 + 0.5}" fill="none" stroke="white" stroke-opacity="0.55" stroke-width="1"/></svg>`) },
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
      `<svg width="${shadowSide}" height="${shadowSide}" xmlns="http://www.w3.org/2000/svg"><circle cx="${radius + pad}" cy="${radius + pad + pad * 0.25}" r="${radius}" fill="black" fill-opacity="${0.3 * opacity}"/></svg>`,
    )).blur(Math.max(1, pad / 2)).png().toBuffer();
    layers.push({
      input: await sharp(shadow).extract({ left: cropLeft, top: cropTop, width: cropWidth, height: cropHeight }).png().toBuffer(),
      left: destLeft,
      top: destTop,
    });
  }
  layers.push({ input: glass, left, top });
  return sharp(imageBytes).composite(layers).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
}
