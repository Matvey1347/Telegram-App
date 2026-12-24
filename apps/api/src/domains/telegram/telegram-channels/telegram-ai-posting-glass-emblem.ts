import sharp from 'sharp';

const clamp = (value: number, min = 0, max = 1) =>
  Math.min(max, Math.max(min, value));
const smoothstep = (from: number, to: number, value: number) => {
  const t = clamp((value - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const luma = (r: number, g: number, b: number) =>
  0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * How the channel avatar sits in the glass badge:
 * - auto: a photo or an already round badge fills the disc, other artwork is etched in and recoloured for the photo;
 * - badge: the avatar always fills the whole disc;
 * - light: the artwork is always etched in light ink (it adapts to any background), never darkened;
 * - glass: the artwork is always etched in, with its own colours, like a real glass bubble.
 */
export const TELEGRAM_AI_POSTING_WATERMARK_LOOKS = [
  'auto',
  'badge',
  'light',
  'glass',
] as const;
export type TelegramAiPostingWatermarkLook =
  (typeof TELEGRAM_AI_POSTING_WATERMARK_LOOKS)[number];
export const normalizeTelegramAiPostingWatermarkLook = (
  value: unknown,
): TelegramAiPostingWatermarkLook =>
  TELEGRAM_AI_POSTING_WATERMARK_LOOKS.find((look) => look === value) ?? 'auto';

export type TelegramAiPostingGlassEmblem = { png: Buffer; fill: boolean };

export const telegramAiPostingCircleSvg = (diameter: number, opacity = 1) =>
  Buffer.from(
    `<svg width="${diameter}" height="${diameter}" xmlns="http://www.w3.org/2000/svg"><circle cx="${diameter / 2}" cy="${diameter / 2}" r="${diameter / 2}" fill="white" fill-opacity="${opacity}"/></svg>`,
  );

/** Mean and the largest per-channel standard deviation of the opaque pixels picked by `take`. */
function colourStats(data: Buffer, take: (index: number) => boolean) {
  const sum = [0, 0, 0];
  const squares = [0, 0, 0];
  let count = 0;
  for (let index = 0; index < data.length; index += 4) {
    if (data[index + 3] < 200 || !take(index / 4)) continue;
    count += 1;
    for (let channel = 0; channel < 3; channel++) {
      sum[channel] += data[index + channel];
      squares[channel] += data[index + channel] ** 2;
    }
  }
  const mean = sum.map((value) => (count ? value / count : 0));
  const spread = Math.max(
    ...[0, 1, 2].map((channel) =>
      Math.sqrt(
        Math.max(
          0,
          (count ? squares[channel] / count : 0) - mean[channel] ** 2,
        ),
      ),
    ),
  );
  return { mean, spread, count };
}

/**
 * A badge-shaped avatar: artwork inside its own round frame on a flat square. The marked area (everything unlike the
 * flat corner colour) is a big, square-ish blob that fills its inscribed circle and leaves almost nothing outside it.
 * Returns that circle (the frame is not always centred in the picture), or null.
 */
function roundFrame(
  data: Buffer,
  size: number,
  corners: ReturnType<typeof colourStats>,
) {
  const marked = new Uint8Array(size * size);
  let minX = size;
  let minY = size;
  let maxX = -1;
  let maxY = -1;
  for (let index = 0; index < size * size; index++) {
    const at = index * 4;
    if (
      Math.hypot(
        data[at] - corners.mean[0],
        data[at + 1] - corners.mean[1],
        data[at + 2] - corners.mean[2],
      ) <= 20
    )
      continue;
    marked[index] = 1;
    const x = index % size;
    const y = Math.floor(index / size);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  if (maxX < 0) return null;
  const boxWidth = maxX - minX + 1;
  const boxHeight = maxY - minY + 1;
  if (
    Math.min(boxWidth, boxHeight) < size * 0.8 ||
    Math.abs(boxWidth - boxHeight) > 0.08 * Math.max(boxWidth, boxHeight)
  )
    return null;
  const centreX = (minX + maxX) / 2;
  const centreY = (minY + maxY) / 2;
  const radius = (boxWidth + boxHeight) / 4;
  let area = 0;
  let filled = 0;
  let ringArea = 0;
  let ringFilled = 0;
  let outside = 0;
  let total = 0;
  for (let index = 0; index < size * size; index++) {
    const distance = Math.hypot(
      (index % size) - centreX,
      Math.floor(index / size) - centreY,
    );
    if (distance <= radius * 0.9) {
      area += 1;
      filled += marked[index];
    } else if (distance >= radius * 0.92 && distance <= radius) {
      ringArea += 1;
      ringFilled += marked[index];
    } else if (distance > radius * 1.03) outside += marked[index];
    total += marked[index];
  }
  // The frame: a nearly unbroken ring at the rim, filled inside, almost nothing beyond it.
  return filled / area >= 0.75 &&
    ringFilled / Math.max(1, ringArea) >= 0.75 &&
    outside / Math.max(1, total) <= 0.03
    ? { centreX, centreY, diameter: radius * 2 }
    : null;
}

/**
 * Turns the channel avatar into the badge content. A photo avatar or one that already is a round badge fills the whole
 * glass disc (the glass is laid over it, no second frame). Other artwork is etched into the glass: its backdrop becomes
 * transparent, only the artwork stays, scaled to sit fully inside the disc and recoloured to stay readable over this very
 * photo (light ink on a dark photo, dark ink on a light one). Everything is built at twice the size and scaled down, so
 * the edges stay smooth.
 */
export async function telegramAiPostingGlassEmblem(
  avatarBytes: Buffer,
  glassSize: number,
  backdropLuma: number,
  look: TelegramAiPostingWatermarkLook = 'auto',
): Promise<TelegramAiPostingGlassEmblem> {
  const side = Math.min(1024, Math.max(2, glassSize * 2));
  const { data, info } = await sharp(avatarBytes, {
    limitInputPixels: 40_000_000,
  })
    .rotate()
    .resize(side, side, { fit: 'cover' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const width = info.width;
  const height = info.height;
  const band = Math.max(2, Math.round(width * 0.06));
  const outerBand = (at: number) => {
    const x = at % width;
    const y = Math.floor(at / width);
    return x < band || y < band || x >= width - band || y >= height - band;
  };
  let translucent = 0;
  for (let index = 3; index < data.length; index += 4)
    if (data[index] < 200) translucent += 1;
  // An avatar with a transparent backdrop already has its own mask: never guess a backdrop colour from its artwork.
  const hasTransparency = translucent > width * height * 0.004;
  const edge = colourStats(data, outerBand);
  let backdrop = edge.count && !hasTransparency ? edge.mean : null;
  let flatBackdrop = !hasTransparency && edge.count > 0 && edge.spread < 22;
  // The four corners of a square avatar lie outside any round artwork: if they are one flat colour, that is the backdrop,
  // even when the artwork reaches the picture's edge.
  const middle = (width - 1) / 2;
  const corners = colourStats(
    data,
    (at) =>
      Math.hypot((at % width) - middle, Math.floor(at / width) - middle) /
        width >
      0.53,
  );
  const flatCorners =
    !hasTransparency && corners.count >= 50 && corners.spread < 22;
  if (flatCorners) {
    backdrop = corners.mean;
    flatBackdrop = true;
  }
  // A round avatar with a flat fill (a coloured disc with a symbol): the fill just inside the circle is the backdrop.
  const ring = colourStats(data, (at) => {
    const distance =
      Math.hypot((at % width) - middle, Math.floor(at / width) - middle) /
      width;
    return distance >= 0.38 && distance <= 0.46;
  });
  // (A glass look cuts by distance from the flat corner colour instead: pale fills inside the frame go clear.)
  const cutByCorners = look === 'glass' && flatCorners;
  if (
    ring.count > 20 &&
    !hasTransparency &&
    !cutByCorners &&
    ring.spread < 26
  ) {
    backdrop = ring.mean;
    flatBackdrop = true;
  }
  const mask = new Float32Array(width * height);
  let inside = 0;
  let marked = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const alpha = data[at + 3] / 255;
      let value = alpha;
      if (alpha > 0.98 && backdrop) {
        const distance = Math.hypot(
          data[at] - backdrop[0],
          data[at + 1] - backdrop[1],
          data[at + 2] - backdrop[2],
        );
        // The cut-off sits above the JPEG fringe, which still carries the backdrop colour.
        value = cutByCorners
          ? smoothstep(55, 140, distance)
          : smoothstep(30, 104, distance);
      }
      mask[y * width + x] = value;
      if (Math.hypot(x - middle, y - middle) <= width * 0.42) {
        inside += 1;
        const coverage =
          alpha > 0.98 && backdrop
            ? smoothstep(
                18,
                96,
                Math.hypot(
                  data[at] - backdrop[0],
                  data[at + 1] - backdrop[1],
                  data[at + 2] - backdrop[2],
                ),
              )
            : alpha;
        if (coverage > 0.5) marked += 1;
      }
    }
  }
  const variety = colourStats(data, () => true).spread;
  const photoLike =
    (hasTransparency ? variety > 50 : !flatBackdrop) &&
    inside > 0 &&
    marked / inside > 0.62;
  const framed =
    photoLike || !flatCorners ? null : roundFrame(data, width, corners);
  if (look === 'badge' || (look === 'auto' && (photoLike || framed))) {
    // A framed avatar is cropped to its own circle, a photo is used whole.
    const zoomed = framed
      ? Math.min(width, Math.round(framed.diameter * 1.01))
      : width;
    const offsetX = framed
      ? clamp(Math.round(framed.centreX - zoomed / 2), 0, width - zoomed)
      : 0;
    const offsetY = framed
      ? clamp(Math.round(framed.centreY - zoomed / 2), 0, height - zoomed)
      : 0;
    // Leave room between the face and the rim, then extend the photo to cover the disc.
    const discSize = look === 'badge' ? Math.max(1, Math.round(glassSize * 0.84)) : glassSize;
    let disc = sharp(data, { raw: { width, height, channels: 4 } })
      .extract({ left: offsetX, top: offsetY, width: zoomed, height: zoomed })
      .resize(discSize, discSize, { kernel: 'lanczos3' });
    if (discSize < glassSize) {
      const remaining = glassSize - discSize;
      const left = Math.floor(remaining / 2);
      const top = Math.round(remaining / 2);
      disc = disc.extend({
        left,
        right: remaining - left,
        top,
        bottom: remaining - top,
        extendWith: 'copy',
      });
    }
    // A photo avatar would look washed out under the glass: lift its colours a little in auto mode.
    if (photoLike && look !== 'badge')
      disc = disc
        .modulate({ brightness: 1.06, saturation: 1.12 })
        .linear(1.06, -6);
    const png = await disc.png().toBuffer();
    // Let the lens show through the full-disc avatar without fading the glass rim.
    const discOpacity = look === 'badge' ? 0.57 : photoLike ? 0.95 : 1;
    return {
      png: await sharp(png)
        .composite([
          {
            input: telegramAiPostingCircleSvg(glassSize, discOpacity),
            blend: 'dest-in',
          },
        ])
        .png()
        .toBuffer(),
      fill: true,
    };
  }
  // Light ink ignores the photo: the glass behind it is tinted instead.
  const lightPhoto = look === 'light' ? false : backdropLuma >= 128;
  const keepColours = look === 'glass';
  // Soften the mask once: JPEG noise would leave a dotted edge.
  const soft = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let total = 0;
      let count = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          total += mask[ny * width + nx];
          count += 1;
        }
      }
      soft[y * width + x] = total / count;
    }
  }
  const out = Buffer.alloc(width * height * 4);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let index = 0; index < width * height; index++) {
    const at = index * 4;
    let r = data[at];
    let g = data[at + 1];
    let b = data[at + 2];
    const alpha =
      Math.min(1, soft[index] * 1.1) * (lightPhoto && !keepColours ? 0.88 : 1);
    const level = luma(r, g, b);
    if (keepColours) {
      // Its own colours; only a little lift on a dark photo so dark parts do not vanish.
      const lift = lightPhoto ? 0 : clamp((205 - level) / 205) * 0.3;
      r += (255 - r) * lift;
      g += (255 - g) * lift;
      b += (255 - b) * lift;
    } else if (lightPhoto) {
      const scale = level > 120 ? 120 / level : 1;
      r *= scale;
      g *= scale;
      b *= scale;
    } else {
      // Not all the way to white: the dark outlines of the artwork must stay a shade darker than its body.
      const lift = clamp((205 - level) / 205) * 0.7;
      r += (255 - r) * lift;
      g += (255 - g) * lift;
      b += (255 - b) * lift;
    }
    out[at] = Math.round(r);
    out[at + 1] = Math.round(g);
    out[at + 2] = Math.round(b);
    out[at + 3] = Math.round(clamp(alpha) * 255);
    if (soft[index] > 0.4) {
      const x = index % width;
      const y = Math.floor(index / width);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }
  // Fit the artwork inside the disc (centred, never clipped by the circle): the farthest artwork pixel from its own centre
  // lands at 43% of the disc size.
  let scale = 1;
  let centreX = middle;
  let centreY = middle;
  if (maxX >= 0) {
    centreX = (minX + maxX) / 2;
    centreY = (minY + maxY) / 2;
    let reach = 1;
    for (let index = 0; index < width * height; index++) {
      if (soft[index] <= 0.4) continue;
      reach = Math.max(
        reach,
        Math.hypot(
          (index % width) - centreX,
          Math.floor(index / width) - centreY,
        ),
      );
    }
    scale = clamp((0.43 * width) / reach, 0.4, 1.15);
  }
  const scaled = Math.max(1, Math.round(width * scale));
  const shiftX = Math.round(width / 2 - centreX * scale);
  const shiftY = Math.round(height / 2 - centreY * scale);
  const padLeft = Math.max(0, shiftX);
  const padTop = Math.max(0, shiftY);
  const cropLeft = Math.max(0, -shiftX);
  const cropTop = Math.max(0, -shiftY);
  const placed = await sharp(
    await sharp(out, { raw: { width, height, channels: 4 } })
      .resize(scaled, scaled, { kernel: 'lanczos3' })
      .extend({
        left: padLeft,
        top: padTop,
        right: Math.max(0, width + cropLeft - scaled - padLeft),
        bottom: Math.max(0, height + cropTop - scaled - padTop),
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .png()
      .toBuffer(),
  )
    .extract({ left: cropLeft, top: cropTop, width, height })
    .resize(glassSize, glassSize, { kernel: 'lanczos3' })
    .png()
    .toBuffer();
  // A faint halo keeps dark outlines readable on a dark photo and white artwork readable on a light one.
  const haloAlpha = await sharp(placed)
    .extractChannel(3)
    .blur(Math.max(0.8, glassSize * 0.022))
    .linear(lightPhoto ? 0.32 : 0.4, 0)
    .png()
    .toBuffer();
  const halo = await sharp({
    create: {
      width: glassSize,
      height: glassSize,
      channels: 3,
      background: lightPhoto
        ? { r: 0, g: 0, b: 0 }
        : { r: 255, g: 255, b: 255 },
    },
  })
    .joinChannel(haloAlpha)
    .png()
    .toBuffer();
  return {
    png: await sharp(halo)
      .composite([{ input: placed }])
      .png()
      .toBuffer(),
    fill: false,
  };
}
