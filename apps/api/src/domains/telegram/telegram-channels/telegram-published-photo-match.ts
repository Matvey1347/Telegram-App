import sharp from 'sharp';

const block = 8;
/**
 * Largest mean difference (0-255) of one 8x8 block in one colour channel.
 * Re-encoded postcards at JPEG quality 75-87 stay under 7.9; a different
 * picture exceeds 100.
 */
const maxBlockDifference = 8;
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
    for (const top of blockStarts(height))
      for (const left of blockStarts(width))
        for (let channel = 0; channel < 3; channel += 1) {
          let sum = 0;
          for (let y = top; y < top + block; y += 1)
            for (let x = left; x < left + block; x += 1) {
              const at = (y * width + x) * 3 + channel;
              sum += expected[at] - actual[at];
            }
          if (Math.abs(sum) > maxBlockDifference * block * block) return false;
        }
    return true;
  } catch {
    return false;
  }
}

/** Every pixel is covered: the last block is aligned to the far edge. */
const blockStarts = (length: number) => [
  ...Array.from({ length: Math.floor(length / block) }, (_, i) => i * block),
  length - block,
];
