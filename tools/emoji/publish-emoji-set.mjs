// Publishes a built emoji set as a new Telegram custom-emoji sticker set.
//   node tools/emoji/publish-emoji-set.mjs <setDir> <pngDir> <setName> <title> <envFile> <outJson> [--resume]
// Reads TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN, TELEGRAM_SYSTEM_BOT_PRODUCTION_USERNAME and
// TELEGRAM_AVATAR_EMOJI_OWNER_USER_ID from <envFile> inside this process: the token never
// reaches argv, stdout or logs. Writes {key: custom_emoji_id} in manifest order to <outJson>.
// Refuses an existing set unless --resume finishes one it left partial; never deletes sets.
import fs from "node:fs";
import path from "node:path";
import { readSet } from "./build-emoji-set.mjs";

const [setDir, pngDir, setName, title, envFile, outJson] = process.argv
  .slice(2)
  .filter((arg) => !arg.startsWith("--"));
if (!outJson)
  throw new Error(
    "usage: publish-emoji-set.mjs <setDir> <pngDir> <setName> <title> <envFile> <outJson> [--resume]",
  );

const env = Object.fromEntries(
  fs
    .readFileSync(envFile, "utf8")
    .split("\n")
    .map((line) => line.match(/^([A-Z0-9_]+)=(.*)$/))
    .filter(Boolean)
    .map(([, key, value]) => [key, value.trim().replace(/^["']|["']$/g, "")]),
);
const token = env.TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN;
const bot = env.TELEGRAM_SYSTEM_BOT_PRODUCTION_USERNAME?.replace(
  /^@/,
  "",
).toLowerCase();
const owner = Number(env.TELEGRAM_AVATAR_EMOJI_OWNER_USER_ID);
if (!token || !bot || !owner)
  throw new Error("bot token, username or owner id is not configured");
if (!setName.endsWith(`_by_${bot}`))
  throw new Error(`set name must end with _by_${bot}`);

async function call(method, body) {
  let response;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      body,
    });
  } catch {
    throw new Error(`${method}: network error`);
  }
  const json = await response.json().catch(() => ({}));
  if (!json.ok) {
    const error = new Error(
      `${method}: ${response.status} ${String(json.description ?? "").slice(0, 200)}`,
    );
    error.description = String(json.description ?? "");
    throw error;
  }
  return json.result;
}
const form = (fields) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.append(key, value);
  return data;
};

const { glyphs } = readSet(setDir);
// Preflight: every file is read before Telegram is touched.
const files = new Map(
  glyphs.map((glyph) => [
    glyph.key,
    fs.readFileSync(path.join(pngDir, `${glyph.key}.png`)),
  ]),
);
const sticker = (glyph, attach, data) => {
  data.append(
    attach,
    new Blob([files.get(glyph.key)], { type: "image/png" }),
    `${glyph.key}.png`,
  );
  // build-emoji-set.mjs --check guarantees an emoji-presentation fallback.
  return {
    sticker: `attach://${attach}`,
    format: "static",
    emoji_list: [glyph.fallback],
  };
};

async function existingSet() {
  try {
    return await call("getStickerSet", form({ name: setName }));
  } catch (error) {
    if (/STICKERSET_INVALID|not found/i.test(error.description ?? ""))
      return null;
    throw error;
  }
}

// A new name is required; --resume only finishes a set this script left
// partial (same name, fewer stickers, created in manifest order).
const existing = await existingSet();
const resume = process.argv.includes("--resume");
if (existing && !resume)
  throw new Error(
    `${setName} already exists; publish under a new name or pass --resume`,
  );
if (existing && existing.stickers.length > glyphs.length)
  throw new Error(
    `${setName} has more stickers than the manifest; refusing to resume`,
  );
let done = existing?.stickers.length ?? 0;
if (!existing) {
  const create = form({
    user_id: String(owner),
    name: setName,
    title,
    sticker_type: "custom_emoji",
  });
  const first = glyphs.slice(0, 50);
  create.append(
    "stickers",
    JSON.stringify(
      first.map((glyph, index) => sticker(glyph, `s${index}`, create)),
    ),
  );
  await call("createNewStickerSet", create);
  done = first.length;
}
for (const glyph of glyphs.slice(done)) {
  const data = form({ user_id: String(owner), name: setName });
  data.append("sticker", JSON.stringify(sticker(glyph, "s0", data)));
  await call("addStickerToSet", data);
}

const set = await call("getStickerSet", form({ name: setName }));
if (set.stickers.length !== glyphs.length)
  throw new Error(
    `expected ${glyphs.length} stickers, got ${set.stickers.length}; rerun with --resume`,
  );
const ids = Object.fromEntries(
  glyphs.map((glyph, index) => [
    glyph.key,
    set.stickers[index].custom_emoji_id,
  ]),
);
fs.writeFileSync(outJson, JSON.stringify(ids, null, 2) + "\n");
console.log(
  `published ${setName}: ${set.stickers.length} custom emoji -> ${outJson}`,
);
