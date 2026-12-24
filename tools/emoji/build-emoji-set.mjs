// Builds a Telegram custom-emoji set from its vector sources (docs/design-system/EMOJI_STYLE.md).
//   node tools/emoji/build-emoji-set.mjs <setDir> <outDir> [--check]
// <setDir> holds manifest.json and one <key>.svg per glyph. The script checks every glyph
// against the style contract, then writes <outDir>/<key>.png (100x100, what Telegram's
// uploadStickerFile takes for static custom emoji) and <outDir>/preview.png: every glyph
// at 100, 64 and 32 px on Telegram's dark and light chat backgrounds.
// --check only validates (CI-friendly, no sharp needed). No network, no randomness.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const STYLE = {
  viewBox: "1 1 22 22",
  size: "100",
  strokeWidth: "2.1",
};

export function readSet(setDir) {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(setDir, "manifest.json"), "utf8"),
  );
  const glyphs = manifest.glyphs.map((glyph) => ({
    ...glyph,
    svg: fs.readFileSync(path.join(setDir, `${glyph.key}.svg`), "utf8"),
  }));
  return { manifest, glyphs };
}

const attr = (svg, name) =>
  svg.match(new RegExp(`<svg[^>]*\\s${name}="([^"]*)"`))?.[1];

/** Returns human-readable problems; an empty list means the set follows the style. */
export function checkSet(setDir) {
  const { manifest, glyphs } = readSet(setDir);
  const problems = [];
  const keys = new Set();
  const fallbacks = new Map();
  const tones = new Set(Object.values(manifest.tones));
  for (const { key, fallback, tone, svg } of glyphs) {
    const where = `${key}.svg`;
    if (!/^[a-z][a-z0-9-]*$/.test(key)) problems.push(`${where}: bad key`);
    if (keys.has(key)) problems.push(`${where}: duplicate key`);
    keys.add(key);
    if (!fallback) problems.push(`${where}: no fallback emoji`);
    // Telegram rejects custom emoji over text-style symbols (🗓 instead of 🗓️, ☐).
    else if (
      !/^\p{Emoji_Presentation}/u.test(fallback) &&
      !fallback.includes("\uFE0F")
    )
      problems.push(
        `${where}: fallback ${fallback} must be an emoji-presentation emoji`,
      );
    if (fallbacks.has(fallback))
      problems.push(
        `${where}: fallback ${fallback} already used by ${fallbacks.get(fallback)}`,
      );
    fallbacks.set(fallback, key);
    if (attr(svg, "viewBox") !== STYLE.viewBox)
      problems.push(`${where}: viewBox must be ${STYLE.viewBox}`);
    if (attr(svg, "width") !== STYLE.size || attr(svg, "height") !== STYLE.size)
      problems.push(`${where}: canvas must be ${STYLE.size}x${STYLE.size}`);
    if (attr(svg, "color") !== manifest.tones[tone])
      problems.push(
        `${where}: color must be tone "${tone}" (${manifest.tones[tone]})`,
      );
    for (const [color] of svg.matchAll(/#[0-9a-fA-F]{3,8}\b/g))
      if (!tones.has(color))
        problems.push(`${where}: color ${color} is outside the palette`);
    const widths = [...svg.matchAll(/stroke-width="([^"]+)"/g)].map(
      (m) => m[1],
    );
    if (widths.length !== 1 || widths[0] !== STYLE.strokeWidth)
      problems.push(
        `${where}: exactly one stroke-width="${STYLE.strokeWidth}" on the glyph group`,
      );
    if (
      /<(rect|image|text|filter|linearGradient|radialGradient)\b|transform=/.test(
        svg,
      )
    )
      problems.push(
        `${where}: only plain paths and circles (no plates, images, text, gradients, filters, transforms)`,
      );
    if (
      !/stroke-linecap="round"/.test(svg) ||
      !/stroke-linejoin="round"/.test(svg)
    )
      problems.push(`${where}: round caps and joins`);
  }
  const files = fs.readdirSync(setDir).filter((name) => name.endsWith(".svg"));
  for (const file of files)
    if (!keys.has(file.slice(0, -4)))
      problems.push(`${file}: not listed in manifest.json`);
  return problems;
}

const BACKGROUNDS = [
  ["#17212B", "#E9EEF4"], // Telegram night chat
  ["#FFFFFF", "#17212B"], // Telegram day chat
];

async function build(setDir, outDir) {
  const sharp = createRequire(path.resolve("apps/api/package.json"))("sharp");
  const { manifest, glyphs } = readSet(setDir);
  fs.mkdirSync(outDir, { recursive: true });
  const render = (svg, size) =>
    sharp(Buffer.from(svg), { density: 72 * (size / 100) * 4 })
      .resize(size, size)
      .png()
      .toBuffer();
  for (const { key, svg } of glyphs)
    fs.writeFileSync(path.join(outDir, `${key}.png`), await render(svg, 100));

  const sizes = [100, 64, 32];
  const cell = 112;
  const label = 22;
  const cols = 10;
  const rowsPerBand = Math.ceil(glyphs.length / cols);
  const bandHeight = rowsPerBand * (cell + label) + 40;
  const bands = BACKGROUNDS.flatMap((bg) =>
    sizes.map((size) => ({ bg, size })),
  );
  const width = cols * cell + 32;
  const height = bands.length * bandHeight + 16;
  const svgBands = bands.map(({ bg: [fill, ink], size }, index) => {
    const y = index * bandHeight + 8;
    const text = `<text x="24" y="${y + 26}" font-family="Helvetica, Arial" font-size="16" fill="${ink}">${manifest.name} · ${glyphs.length} glyphs · ${size}px</text>`;
    const labels = glyphs.map(({ key }, i) => {
      const x = 16 + (i % cols) * cell + cell / 2;
      const ly = y + 40 + Math.floor(i / cols) * (cell + label) + cell + 14;
      return `<text x="${x}" y="${ly}" text-anchor="middle" font-family="Helvetica, Arial" font-size="12" fill="${ink}">${key}</text>`;
    });
    return `<rect x="0" y="${y}" width="${width}" height="${bandHeight - 4}" fill="${fill}"/>${text}${labels.join("")}`;
  });
  const base = sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#0B0F14"/>${svgBands.join("")}</svg>`,
    ),
  );
  const composites = [];
  for (const [index, { size }] of bands.entries()) {
    const y = index * bandHeight + 8;
    for (const [i, { svg }] of glyphs.entries()) {
      composites.push({
        input: await render(svg, size),
        left: 16 + (i % cols) * cell + Math.round((cell - size) / 2),
        top:
          y +
          40 +
          Math.floor(i / cols) * (cell + label) +
          Math.round((cell - size) / 2),
      });
    }
  }
  await base
    .composite(composites)
    .png()
    .toFile(path.join(outDir, "preview.png"));
  return glyphs.length;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [setDir, outDir] = process.argv
    .slice(2)
    .filter((arg) => !arg.startsWith("--"));
  if (!setDir)
    throw new Error("usage: build-emoji-set.mjs <setDir> <outDir> [--check]");
  const problems = checkSet(setDir);
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  if (process.argv.includes("--check")) {
    console.log(`${setDir}: style ok`);
  } else {
    if (!outDir)
      throw new Error("usage: build-emoji-set.mjs <setDir> <outDir> [--check]");
    console.log(
      `rendered ${await build(setDir, outDir)} glyphs + preview.png to ${outDir}`,
    );
  }
}
