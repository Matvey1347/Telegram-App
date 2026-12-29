import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));
const text = (path) => read(path).toString("utf8");

// iOS fills transparent pixels with black and falls back to a letter icon when
// the icon cannot be fetched, so home-screen icons must be opaque PNGs of the
// exact size and must live under a fresh file name (iOS caches failed fetches).
function png(path) {
  const buffer = read(path);
  assert.equal(buffer.subarray(1, 4).toString(), "PNG", `${path} is not a PNG`);
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), colorType: buffer[25] };
}

const apps = [
  { name: "Nexeloq", dir: "apps/web/public/brand/v2", prefix: "app-icon-white", layout: "apps/web/src/app/(internal)/layout.tsx", manifest: "apps/web/src/app/manifest.ts" },
  // The spare old design: its pages keep the blue icon, the installed app is always the green one.
  { name: "Nexeloq old design", dir: "apps/web/public/brand", prefix: "nexeloq-icon-v2", layout: "apps/web/src/app/layout.tsx" },
  { name: "Progress", dir: "tools/agents/progress-site/brand", prefix: "progress", layout: "tools/agents/progress-site/index.html", manifest: "tools/agents/progress-site/manifest.webmanifest" },
];

for (const app of apps) {
  test(`${app.name} home-screen icons are opaque and correctly sized`, () => {
    for (const size of [180, 192, 512]) {
      const icon = png(`${app.dir}/${app.prefix}-${size}.png`);
      assert.deepEqual([icon.width, icon.height], [size, size]);
      assert.equal(icon.colorType, 2, `${app.prefix}-${size}.png must be RGB without an alpha channel`);
    }
  });

  test(`${app.name} declares the apple touch icon and manifest icons`, () => {
    assert.match(text(app.layout), new RegExp(`${app.prefix}-180\\.png`));
    if (!app.manifest) return;
    const manifest = text(app.manifest);
    assert.match(manifest, new RegExp(`${app.prefix}-192\\.png`));
    assert.match(manifest, new RegExp(`${app.prefix}-512\\.png`));
  });
}

test("Progress site declares favicon, apple icon and manifest in the page head", () => {
  const html = text("tools/agents/progress-site/index.html");
  assert.match(html, /<link rel="icon" href="brand\/progress-64\.png">/);
  assert.match(html, /<link rel="apple-touch-icon" href="brand\/progress-180\.png">/);
  assert.match(html, /<link rel="manifest" href="manifest\.webmanifest">/);
  assert.equal(png("tools/agents/progress-site/brand/progress-64.png").width, 64);
});

test("Nexeloq does not ship an app-router favicon.ico that Chrome on iOS prefers over the apple-touch icon", () => {
  assert.throws(() => read("apps/web/src/app/favicon.ico"));
  assert.ok(read("apps/web/public/favicon.ico").length > 0);
  assert.match(text("apps/web/src/app/layout.tsx"), /sizes: '180x180'/);
});

test("Nexeloq rel=icon is a large PNG like Groshly, not a 64px favicon that iOS may pick for the home-screen icon", () => {
  const layout = read("apps/web/src/app/layout.tsx").toString();
  assert.doesNotMatch(layout, /favicon-prod\.png/);
  assert.match(layout, /icon: \[\{ url: '\/brand\/nexeloq-icon-v2-192\.png'/);
});
