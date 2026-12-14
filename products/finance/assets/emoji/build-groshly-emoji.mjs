// Renders the Groshly emoji glyphs to 100x100 PNG files: node build-groshly-emoji.mjs <outDir>
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { GLYPHS, glyphSvg } from './groshly-emoji-glyphs.mjs';

const outDir = process.argv[2];
if (!outDir) throw new Error('usage: build-groshly-emoji.mjs <outDir>');
const sharp = createRequire(path.resolve(process.cwd(), 'noop.js'))('sharp');
fs.mkdirSync(outDir, { recursive: true });
for (const [key, , body] of GLYPHS) {
  const png = await sharp(Buffer.from(glyphSvg(body)), { density: 576 })
    .resize(100, 100)
    .png()
    .toBuffer();
  fs.writeFileSync(path.join(outDir, `${key}.png`), png);
}
console.log(`rendered ${GLYPHS.length} glyphs to ${outDir}`);
