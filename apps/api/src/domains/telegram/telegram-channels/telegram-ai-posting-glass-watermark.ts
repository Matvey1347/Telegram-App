import sharp from 'sharp';
import {
  telegramAiPostingCircleSvg,
  telegramAiPostingGlassEmblem,
  type TelegramAiPostingWatermarkLook,
} from './telegram-ai-posting-glass-emblem';

export type TelegramAiPostingWatermarkBox = {
  size: number;
  ringSize: number;
  left: number;
  top: number;
};

const clamp = (value: number, min = 0, max = 1) =>
  Math.min(max, Math.max(min, value));
const smoothstep = (from: number, to: number, value: number) => {
  const t = clamp((value - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const luma = (r: number, g: number, b: number) =>
  0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * Brightness (0-255) and detail ("spread", the standard deviation of the brightness) of the photo under the badge.
 * Brightness picks the glass style (lit on a dark photo, smoked on a light one); a high spread (ornaments, foliage,
 * text) means the emblem would merge with the picture, so the badge gets a white backing.
 */
export async function telegramAiPostingBackdropStats(
  imageBytes: Buffer,
  left: number,
  top: number,
  side: number,
) {
  const { data } = await sharp(imageBytes)
    .extract({ left, top, width: side, height: side })
    .resize(48, 48, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const values: number[] = [];
  for (let index = 0; index < data.length; index += 3)
    values.push(luma(data[index], data[index + 1], data[index + 2]));
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const spread = Math.sqrt(
    values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length,
  );
  return { luma: mean, spread };
}

/** 0 on calm ground, up to 0.85 on a busy one (ornaments, foliage, lettering). */
export function telegramAiPostingBackingStrength(spread: number) {
  return 0.85 * smoothstep(20, 38, spread);
}

/**
 * Liquid Glass watermark, iOS style: a thin clear glass shell with the (etched) avatar under it. The glass adapts to the
 * photo below it so it reads on cream paper and on a night sky alike.
 */
export async function addTelegramAiPostingGlassWatermark(
  imageBytes: Buffer,
  avatarBytes: Buffer,
  box: TelegramAiPostingWatermarkBox,
  opacityPercent: number,
  look: TelegramAiPostingWatermarkLook = 'auto',
) {
  const metadata = await sharp(imageBytes).metadata();
  const width = metadata.width ?? 1024;
  const height = metadata.height ?? 1024;
  const { ringSize, left, top } = box;
  const glassSize = Math.max(1, Math.min(ringSize, width - left, height - top));
  const opacity = Math.min(100, Math.max(10, opacityPercent)) / 100;
  const radius = glassSize / 2;
  const stats = await telegramAiPostingBackdropStats(
    imageBytes,
    left,
    top,
    glassSize,
  );
  // With a white backing the etched artwork sits on a light ground whatever the photo is. A full-disc avatar covers it all.
  // The always-light style uses the same clear glass on light and dark photos.
  const wantedBacking =
    look === 'light' ? 0 : telegramAiPostingBackingStrength(stats.spread);
  const emblem = await telegramAiPostingGlassEmblem(
    avatarBytes,
    glassSize,
    stats.luma * (1 - wantedBacking) + 245 * wantedBacking,
    look,
  );
  const backing = emblem.fill ? 0 : wantedBacking;
  const backdropLuma = stats.luma * (1 - backing) + 245 * backing;
  // 0 on a dark photo ... 1 on a light one.
  const light = look === 'light' ? 0 : smoothstep(70, 190, backdropLuma);
  // An avatar that already is a round badge keeps its own frame: the glass only adds a faint edge, not a second rim.
  const isBadge = look === 'badge';
  const rimK = isBadge ? 0.92 : emblem.fill ? 0.3 : 1;
  // Lens: the central 80% of the area under the badge stretched over the whole disc.
  const lensSide = Math.max(1, Math.round(glassSize * 0.8));
  const lensOffset = Math.floor((glassSize - lensSide) / 2);
  const lensImage = sharp(imageBytes)
    .extract({
      left: left + lensOffset,
      top: top + lensOffset,
      width: lensSide,
      height: lensSide,
    })
    .resize(glassSize, glassSize, { kernel: 'cubic' })
    .modulate({ brightness: 1.05, saturation: 1.25 });
  if (isBadge) lensImage.blur(Math.max(0.3, glassSize * 0.006));
  const lens = await sharp(await lensImage.png().toBuffer())
    .composite([
      { input: telegramAiPostingCircleSvg(glassSize), blend: 'dest-in' },
    ])
    .png()
    .toBuffer();
  const frost = (isBadge ? 0.18 : 0.2) * (1 - light);
  const smoke = (isBadge ? 0.15 : 0.2) * light;
  const rimWidth = Math.max(2, glassSize / 36);
  const outline = Math.max(1, glassSize / 70);
  const tint = `<circle cx="${radius}" cy="${radius}" r="${radius}" fill="white" fill-opacity="${frost}"/>
      <circle cx="${radius}" cy="${radius}" r="${radius}" fill="black" fill-opacity="${smoke}"/>`;
  // Light ink must stay bright: its glass tint goes under the artwork, not over it.
  const tintUnder = Buffer.from(
    `<svg width="${glassSize}" height="${glassSize}" xmlns="http://www.w3.org/2000/svg">${look === 'light' ? tint : ''}</svg>`,
  );
  const overlay = Buffer.from(
    `<svg width="${glassSize}" height="${glassSize}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="rim" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="white" stop-opacity="${rimK}"/><stop offset="0.3" stop-color="white" stop-opacity="${(0.4 + 0.3 * (1 - light)) * rimK}"/>
          <stop offset="0.7" stop-color="white" stop-opacity="${(0.4 + 0.3 * (1 - light)) * rimK}"/><stop offset="1" stop-color="white" stop-opacity="${0.95 * rimK}"/>
        </linearGradient>
        <radialGradient id="edge" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0.78" stop-color="black" stop-opacity="0"/><stop offset="1" stop-color="black" stop-opacity="${(0.16 + 0.16 * light) * (emblem.fill ? 0.5 : 1)}"/>
        </radialGradient>
        <radialGradient id="glow" cx="0.72" cy="0.78" r="0.45">
          <stop offset="0" stop-color="white" stop-opacity="${0.3 * (1 - 0.6 * light)}"/><stop offset="1" stop-color="white" stop-opacity="0"/>
        </radialGradient>
      </defs>
      ${look === 'light' ? '' : tint}
      <circle cx="${radius}" cy="${radius}" r="${radius}" fill="url(#edge)"/>
      <circle cx="${radius}" cy="${radius}" r="${radius}" fill="url(#glow)"/>
      <circle cx="${radius}" cy="${radius}" r="${radius - 1}" fill="none" stroke="url(#rim)" stroke-width="${rimWidth}"/>
      <circle cx="${radius}" cy="${radius}" r="${radius - rimWidth - 0.5}" fill="none" stroke="black" stroke-opacity="${0.28 * light * rimK}" stroke-width="${outline}"/>
      <circle cx="${radius}" cy="${radius}" r="${radius - 0.5}" fill="none" stroke="black" stroke-opacity="${0.4 * light * rimK}" stroke-width="${outline}"/>
      <circle cx="${radius}" cy="${radius}" r="${radius - Math.max(3, glassSize / 18)}" fill="none" stroke="white" stroke-opacity="${0.14 + 0.12 * (1 - light)}" stroke-width="1"/>
      ${isBadge ? `
        <g transform="scale(${glassSize / 100})" fill="none" stroke="white" stroke-linecap="round">
          <path d="M 22 32 A 33 33 0 0 1 55 17.4" stroke-width="1.6" stroke-opacity="0.22"/>
        </g>` : ''}
    </svg>`,
  );
  const backingDisc = Buffer.from(
    `<svg width="${glassSize}" height="${glassSize}" xmlns="http://www.w3.org/2000/svg"><circle cx="${radius}" cy="${radius}" r="${radius}" fill="white" fill-opacity="${backing}"/></svg>`,
  );
  const glass = await sharp(lens)
    .composite([
      { input: backingDisc },
      { input: tintUnder },
      { input: emblem.png },
      { input: overlay },
      {
        input: Buffer.from(
          `<svg width="${glassSize}" height="${glassSize}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="white" fill-opacity="${opacity}"/></svg>`,
        ),
        blend: 'dest-in',
      },
    ])
    .png()
    .toBuffer();
  const layers: sharp.OverlayOptions[] = [];
  // Soft drop shadow, deeper on a light photo, cropped to the photo so it still shows near an edge.
  const pad = Math.round(glassSize * 0.18);
  const shadowSide = glassSize + 2 * pad;
  const destLeft = Math.max(0, left - pad);
  const destTop = Math.max(0, top - pad);
  const cropLeft = destLeft - (left - pad);
  const cropTop = destTop - (top - pad);
  const cropWidth = Math.min(shadowSide - cropLeft, width - destLeft);
  const cropHeight = Math.min(shadowSide - cropTop, height - destTop);
  if (cropWidth > 0 && cropHeight > 0) {
    const shadow = await sharp(
      Buffer.from(
        `<svg width="${shadowSide}" height="${shadowSide}" xmlns="http://www.w3.org/2000/svg"><circle cx="${radius + pad}" cy="${radius + pad + pad * 0.25}" r="${radius}" fill="black" fill-opacity="${(0.24 + 0.2 * light) * opacity}"/></svg>`,
      ),
    )
      .blur(Math.max(1, pad / 2))
      .png()
      .toBuffer();
    layers.push({
      input: await sharp(shadow)
        .extract({
          left: cropLeft,
          top: cropTop,
          width: cropWidth,
          height: cropHeight,
        })
        .png()
        .toBuffer(),
      left: destLeft,
      top: destTop,
    });
  }
  layers.push({ input: glass, left, top });
  return sharp(imageBytes)
    .composite(layers)
    .jpeg({ quality: 90, mozjpeg: true })
    .toBuffer();
}
