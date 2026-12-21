import sharp from 'sharp';

export type TelegramAiPostingWatermarkBox = { size: number; ringSize: number; left: number; top: number };

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const smoothstep = (from: number, to: number, value: number) => {
  const t = clamp((value - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * Brightness (0-255) and detail ("spread", the standard deviation of the brightness) of the photo under the badge.
 * Brightness picks the glass style (lit on a dark photo, smoked on a light one); a high spread (ornaments, foliage,
 * text) means the emblem would merge with the picture, so the badge gets a white backing.
 */
export async function telegramAiPostingBackdropStats(imageBytes: Buffer, left: number, top: number, side: number) {
  const { data } = await sharp(imageBytes)
    .extract({ left, top, width: side, height: side })
    .resize(48, 48, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const values: number[] = [];
  for (let index = 0; index < data.length; index += 3) values.push(luma(data[index], data[index + 1], data[index + 2]));
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const spread = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
  return { luma: mean, spread };
}

/** 0 on calm ground, up to 0.85 on a busy one (ornaments, foliage, lettering). */
export function telegramAiPostingBackingStrength(spread: number) {
  return 0.85 * smoothstep(20, 38, spread);
}

/**
 * Turns the channel avatar into an emblem etched into the glass instead of a pasted picture: the avatar's backdrop
 * becomes transparent and only its artwork stays, recoloured to stay readable over this very photo (dark ink on a light
 * photo, light ink on a dark one). An avatar that is itself a full photo is kept whole at reduced opacity.
 */
export async function telegramAiPostingEtchedAvatar(avatarBytes: Buffer, side: number, backdropLuma: number) {
  const { data, info } = await sharp(avatarBytes, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize(side, side, { fit: 'cover' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const width = info.width;
  const height = info.height;
  const band = Math.max(2, Math.round(width * 0.06));
  let translucent = 0;
  for (let index = 3; index < data.length; index += 4) if (data[index] < 200) translucent += 1;
  // An avatar with a transparent backdrop already has its own mask: never guess a backdrop colour from its artwork.
  const hasTransparency = translucent > width * height * 0.004;
  const edge = [0, 0, 0];
  const edgeSquares = [0, 0, 0];
  let edgeCount = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x >= band && y >= band && x < width - band && y < height - band) continue;
      const at = (y * width + x) * 4;
      if (data[at + 3] < 200) continue;
      edge[0] += data[at];
      edge[1] += data[at + 1];
      edge[2] += data[at + 2];
      edgeSquares[0] += data[at] ** 2;
      edgeSquares[1] += data[at + 1] ** 2;
      edgeSquares[2] += data[at + 2] ** 2;
      edgeCount += 1;
    }
  }
  let backdrop = edgeCount && !hasTransparency ? edge.map((value) => value / edgeCount) : null;
  let flatBackdrop = !hasTransparency && edgeCount > 0 && Math.max(...[0, 1, 2].map((channel) =>
    Math.sqrt(Math.max(0, edgeSquares[channel] / edgeCount - (edge[channel] / edgeCount) ** 2)))) < 22;
  // A round avatar with a flat fill (a coloured disc with a symbol): the fill just inside the circle is the backdrop.
  const ring: number[][] = [];
  const middle = (width - 1) / 2;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const distance = Math.hypot(x - middle, y - middle) / width;
      if (distance < 0.38 || distance > 0.46) continue;
      const at = (y * width + x) * 4;
      if (data[at + 3] >= 200) ring.push([data[at], data[at + 1], data[at + 2]]);
    }
  }
  if (ring.length > 20 && !hasTransparency) {
    const mean = [0, 1, 2].map((channel) => ring.reduce((sum, pixel) => sum + pixel[channel], 0) / ring.length);
    const spread = Math.max(...[0, 1, 2].map((channel) =>
      Math.sqrt(ring.reduce((sum, pixel) => sum + (pixel[channel] - mean[channel]) ** 2, 0) / ring.length)));
    if (spread < 26) {
      backdrop = mean;
      flatBackdrop = true;
    }
  }
  const mask = new Float32Array(width * height);
  const centre = (width - 1) / 2;
  let inside = 0;
  let marked = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const alpha = data[at + 3] / 255;
      let value = alpha;
      if (alpha > 0.98 && backdrop) {
        const distance = Math.hypot(data[at] - backdrop[0], data[at + 1] - backdrop[1], data[at + 2] - backdrop[2]);
        value = smoothstep(18, 96, distance);
      }
      mask[y * width + x] = value;
      if (Math.hypot(x - centre, y - centre) <= width * 0.42) {
        inside += 1;
        if (value > 0.5) marked += 1;
      }
    }
  }
  // Colour variety of the opaque pixels tells a photo (high) from flat artwork (low).
  const sum = [0, 0, 0];
  const squares = [0, 0, 0];
  let opaque = 0;
  for (let index = 0; index < data.length; index += 4) {
    if (data[index + 3] < 200) continue;
    opaque += 1;
    for (let channel = 0; channel < 3; channel++) {
      sum[channel] += data[index + channel];
      squares[channel] += data[index + channel] ** 2;
    }
  }
  const variety = opaque
    ? Math.max(...[0, 1, 2].map((channel) => Math.sqrt(Math.max(0, squares[channel] / opaque - (sum[channel] / opaque) ** 2))))
    : 0;
  const photoLike = (hasTransparency ? variety > 50 : !flatBackdrop) && inside > 0 && marked / inside > 0.62;
  const lightPhoto = backdropLuma >= 128;
  const out = Buffer.alloc(width * height * 4);
  for (let index = 0; index < width * height; index++) {
    const at = index * 4;
    let r = data[at];
    let g = data[at + 1];
    let b = data[at + 2];
    let alpha = photoLike ? Math.min(data[at + 3] / 255, 0.62) : Math.min(1, mask[index] * 1.12) * (lightPhoto ? 0.88 : 1);
    if (!photoLike) {
      const level = luma(r, g, b);
      if (lightPhoto) {
        const scale = level > 120 ? 120 / level : 1;
        r *= scale;
        g *= scale;
        b *= scale;
      } else {
        const lift = clamp((205 - level) / 205);
        r += (255 - r) * lift;
        g += (255 - g) * lift;
        b += (255 - b) * lift;
      }
    }
    out[at] = Math.round(r);
    out[at + 1] = Math.round(g);
    out[at + 2] = Math.round(b);
    out[at + 3] = Math.round(clamp(alpha) * 255);
  }
  return sharp(out, { raw: { width, height, channels: 4 } }).png().toBuffer();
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
) {
  const metadata = await sharp(imageBytes).metadata();
  const width = metadata.width ?? 1024;
  const height = metadata.height ?? 1024;
  const { ringSize, left, top } = box;
  const glassSize = Math.max(1, Math.min(ringSize, width - left, height - top));
  const opacity = Math.min(100, Math.max(10, opacityPercent)) / 100;
  const radius = glassSize / 2;
  const stats = await telegramAiPostingBackdropStats(imageBytes, left, top, glassSize);
  const backing = telegramAiPostingBackingStrength(stats.spread);
  // With a white backing the emblem sits on a light ground whatever the photo is.
  const backdropLuma = stats.luma * (1 - backing) + 245 * backing;
  // 0 on a dark photo ... 1 on a light one.
  const light = smoothstep(70, 190, backdropLuma);
  const avatarSize = Math.max(1, Math.round(glassSize * 0.84));
  const inset = Math.round((glassSize - avatarSize) / 2);
  const circle = (diameter: number) => Buffer.from(
    `<svg width="${diameter}" height="${diameter}" xmlns="http://www.w3.org/2000/svg"><circle cx="${diameter / 2}" cy="${diameter / 2}" r="${diameter / 2}" fill="white"/></svg>`,
  );
  const emblem = await sharp(await telegramAiPostingEtchedAvatar(avatarBytes, avatarSize, backdropLuma))
    .composite([{ input: circle(avatarSize), blend: 'dest-in' }]).png().toBuffer();
  // Lens: the central 80% of the area under the badge stretched over the whole disc.
  const lensSide = Math.max(1, Math.round(glassSize * 0.8));
  const lensOffset = Math.floor((glassSize - lensSide) / 2);
  const lens = await sharp(
    await sharp(imageBytes)
      .extract({ left: left + lensOffset, top: top + lensOffset, width: lensSide, height: lensSide })
      .resize(glassSize, glassSize, { kernel: 'cubic' })
      .modulate({ brightness: 1.05, saturation: 1.25 })
      .png()
      .toBuffer(),
  ).composite([{ input: circle(glassSize), blend: 'dest-in' }]).png().toBuffer();
  const frost = 0.2 * (1 - light);
  const smoke = 0.2 * light;
  const rimWidth = Math.max(2, glassSize / 36);
  const outline = Math.max(1, glassSize / 70);
  const overlay = Buffer.from(
    `<svg width="${glassSize}" height="${glassSize}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="rim" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="white" stop-opacity="1"/><stop offset="0.3" stop-color="white" stop-opacity="${0.4 + 0.3 * (1 - light)}"/>
          <stop offset="0.7" stop-color="white" stop-opacity="${0.4 + 0.3 * (1 - light)}"/><stop offset="1" stop-color="white" stop-opacity="0.95"/>
        </linearGradient>
        <radialGradient id="edge" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0.78" stop-color="black" stop-opacity="0"/><stop offset="1" stop-color="black" stop-opacity="${0.16 + 0.16 * light}"/>
        </radialGradient>
        <radialGradient id="glow" cx="0.72" cy="0.78" r="0.45">
          <stop offset="0" stop-color="white" stop-opacity="${0.3 * (1 - 0.6 * light)}"/><stop offset="1" stop-color="white" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <circle cx="${radius}" cy="${radius}" r="${radius}" fill="white" fill-opacity="${frost}"/>
      <circle cx="${radius}" cy="${radius}" r="${radius}" fill="black" fill-opacity="${smoke}"/>
      <circle cx="${radius}" cy="${radius}" r="${radius}" fill="url(#edge)"/>
      <circle cx="${radius}" cy="${radius}" r="${radius}" fill="url(#glow)"/>
      <circle cx="${radius}" cy="${radius}" r="${radius - 1}" fill="none" stroke="url(#rim)" stroke-width="${rimWidth}"/>
      <circle cx="${radius}" cy="${radius}" r="${radius - rimWidth - 0.5}" fill="none" stroke="black" stroke-opacity="${0.28 * light}" stroke-width="${outline}"/>
      <circle cx="${radius}" cy="${radius}" r="${radius - 0.5}" fill="none" stroke="black" stroke-opacity="${0.4 * light}" stroke-width="${outline}"/>
      <circle cx="${radius}" cy="${radius}" r="${radius - Math.max(3, glassSize / 18)}" fill="none" stroke="white" stroke-opacity="${0.14 + 0.12 * (1 - light)}" stroke-width="1"/>
      <path d="M ${radius * 0.3} ${radius * 0.52} A ${radius * 0.82} ${radius * 0.82} 0 0 1 ${radius * 0.98} ${radius * 0.17}" fill="none" stroke="white" stroke-opacity="0.9" stroke-width="${Math.max(1.4, glassSize / 34)}" stroke-linecap="round"/>
    </svg>`,
  );
  const backingDisc = Buffer.from(
    `<svg width="${glassSize}" height="${glassSize}" xmlns="http://www.w3.org/2000/svg"><circle cx="${radius}" cy="${radius}" r="${radius}" fill="white" fill-opacity="${backing}"/></svg>`,
  );
  const glass = await sharp(lens)
    .composite([
      { input: backingDisc },
      { input: emblem, left: inset, top: inset },
      { input: overlay },
      { input: Buffer.from(`<svg width="${glassSize}" height="${glassSize}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="white" fill-opacity="${opacity}"/></svg>`), blend: 'dest-in' },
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
    const shadow = await sharp(Buffer.from(
      `<svg width="${shadowSide}" height="${shadowSide}" xmlns="http://www.w3.org/2000/svg"><circle cx="${radius + pad}" cy="${radius + pad + pad * 0.25}" r="${radius}" fill="black" fill-opacity="${(0.24 + 0.2 * light) * opacity}"/></svg>`,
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
