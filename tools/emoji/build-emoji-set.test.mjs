import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkSet, readSet } from "./build-emoji-set.mjs";

const NEXELOQ = "packages/shared/assets/nexeloq-emoji";

test("the Nexeloq emoji set follows the style contract", () => {
  assert.deepEqual(checkSet(NEXELOQ), []);
});

test("every Nexeloq glyph has a unique key and a unique fallback emoji", () => {
  const { glyphs } = readSet(NEXELOQ);
  assert.equal(new Set(glyphs.map((g) => g.key)).size, glyphs.length);
  assert.equal(new Set(glyphs.map((g) => g.fallback)).size, glyphs.length);
});

function brokenCopy(edit) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "emoji-set-"));
  for (const name of fs.readdirSync(NEXELOQ))
    fs.copyFileSync(path.join(NEXELOQ, name), path.join(dir, name));
  edit(dir);
  return dir;
}

test("the check rejects off-palette colors, other line widths and plates", () => {
  const dir = brokenCopy((d) => {
    const file = path.join(d, "add.svg");
    fs.writeFileSync(
      file,
      fs
        .readFileSync(file, "utf8")
        .replace('stroke-width="2.1"', 'stroke-width="3"')
        .replace("<path", '<rect width="24" height="24" fill="#123456"/><path'),
    );
  });
  const problems = checkSet(dir).join("\n");
  assert.match(problems, /add\.svg: color #123456 is outside the palette/);
  assert.match(problems, /add\.svg: only plain paths and circles \(no plates/);
  assert.match(problems, /add\.svg: exactly one stroke-width="2\.1"/);
});

test("the check rejects glyph files missing from the manifest", () => {
  const dir = brokenCopy((d) =>
    fs.copyFileSync(path.join(d, "add.svg"), path.join(d, "stray.svg")),
  );
  assert.match(
    checkSet(dir).join("\n"),
    /stray\.svg: not listed in manifest\.json/,
  );
});

test("the committed Nexeloq TypeScript module matches the SVGs and published ids", async () => {
  const { emitTs } = await import("./emit-ts.mjs");
  assert.equal(
    fs.readFileSync(
      "packages/shared/src/nexeloq-emoji-set.generated.ts",
      "utf8",
    ),
    emitTs(NEXELOQ),
    "run: node tools/emoji/emit-ts.mjs packages/shared/assets/nexeloq-emoji packages/shared/src/nexeloq-emoji-set.generated.ts",
  );
});

test("the check rejects text-style fallbacks Telegram would refuse", () => {
  const dir = brokenCopy((d) => {
    const file = path.join(d, "manifest.json");
    fs.writeFileSync(
      file,
      fs.readFileSync(file, "utf8").replace('"🗓️"', '"🗓"'),
    );
  });
  assert.match(
    checkSet(dir).join("\n"),
    /days\.svg: fallback 🗓 must be an emoji-presentation emoji/,
  );
});

test('the Groshly emoji set follows the style contract', () => {
  assert.deepEqual(checkSet('products/finance/assets/emoji'), []);
});
