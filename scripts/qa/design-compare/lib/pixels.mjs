import { PNG } from 'pngjs';

/** Exact number of differing pixels; pixels only one of the two images has count too. */
export function countDiffPixels(first, second) {
  if (first.equals(second)) return 0;
  const a = PNG.sync.read(first);
  const b = PNG.sync.read(second);
  let diff = 0;
  for (let y = 0; y < Math.max(a.height, b.height); y++) {
    for (let x = 0; x < Math.max(a.width, b.width); x++) {
      if (x >= a.width || x >= b.width || y >= a.height || y >= b.height) { diff++; continue; }
      if (a.data.readUInt32BE((y * a.width + x) * 4) !== b.data.readUInt32BE((y * b.width + x) * 4)) diff++;
    }
  }
  return diff;
}
