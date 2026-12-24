import sharp from 'sharp';

const block = 8;
/**
 * Limits (0-255) for one 8x8 block in one colour channel, measured on postcards
 * re-encoded at JPEG quality 75-87. The shift is signed and catches faint
 * recolouring. The error is unsigned, so opposite differences cannot cancel; it
 * may grow only with the loss a reference encoding shows in the same block.
 * Pattern changes of only a few levels stay within encoding noise and can pass.
 */
const maxShift = 8;
const baseError = 7;
const maxError = 24;
const minimumLongSide = 800;

const pixels = (image: sharp.Sharp) =>
  image
    .toColourspace('srgb')
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

/**
 * Whether Telegram's stored photo shows the uploaded picture. Telegram
 * re-encodes uploads, so differing bytes are compared over the whole picture at
 * the size Telegram kept. Unreadable or differently shaped images never match.
 */
export async function publishedPhotoMatches(uploaded: Buffer, live: Buffer) {
  if (uploaded.equals(live)) return true;
  try {
    const open = (bytes: Buffer) =>
      sharp(bytes, { limitInputPixels: 40_000_000 }).rotate();
    const { data: actual, info } = await pixels(open(live));
    const { data: source, info: size } = await pixels(open(uploaded));
    const { width, height, channels } = info;
    const scale = Math.max(width, height) / Math.max(size.width, size.height);
    if (
      channels !== 3 ||
      size.channels !== 3 ||
      scale > 1 ||
      Math.abs(size.width * scale - width) > 1 ||
      Math.abs(size.height * scale - height) > 1 ||
      Math.min(width, height) < block ||
      Math.max(width, height) <
        Math.min(minimumLongSide, Math.max(size.width, size.height))
    )
      return false;
    const expected =
      scale === 1
        ? source
        : await sharp(source, { raw: { ...size, channels: 3 } })
            .resize(width, height, { fit: 'fill' })
            .raw()
            .toBuffer();
    const encoded = await referenceEncoding(source, size, width, height);
    for (const top of blockStarts(height))
      for (const left of blockStarts(width))
        for (let channel = 0; channel < 3; channel += 1) {
          let shift = 0;
          let error = 0;
          let loss = 0;
          for (let y = top; y < top + block; y += 1)
            for (let x = left; x < left + block; x += 1) {
              const at = (y * width + x) * 3 + channel;
              const difference = expected[at] - actual[at];
              shift += difference;
              error += Math.abs(difference);
              loss += Math.abs(expected[at] - encoded[at]);
            }
          const area = block * block;
          if (
            Math.abs(shift) > maxShift * area ||
            error > Math.min(baseError * area + 2 * loss, maxError * area)
          )
            return false;
        }
    return true;
  } catch {
    return false;
  }
}

/** Another plausible resize and encoding of the upload, to measure honest loss. */
async function referenceEncoding(
  source: Buffer,
  size: sharp.OutputInfo,
  width: number,
  height: number,
) {
  const jpeg = await sharp(source, { raw: { ...size, channels: 3 } })
    .resize(width, height, { fit: 'fill', kernel: 'mitchell' })
    .jpeg({ quality: 75 })
    .toBuffer();
  return (await pixels(sharp(jpeg))).data;
}

/** Every pixel is covered: the last block is aligned to the far edge. */
const blockStarts = (length: number) => [
  ...Array.from({ length: Math.floor(length / block) }, (_, i) => i * block),
  length - block,
];
