// Publishes a built emoji set as a new Telegram custom-emoji sticker set.
//   node tools/emoji/publish-emoji-set.mjs <setDir> <pngDir> <setName> <title> <envFile> <outJson>
// Reads TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN, TELEGRAM_SYSTEM_BOT_PRODUCTION_USERNAME and
// TELEGRAM_AVATAR_EMOJI_OWNER_USER_ID from <envFile> inside this process: the token never
// reaches argv, stdout or logs. Writes {key: custom_emoji_id} in manifest order to <outJson>.
// Refuses to touch a set that already exists (never edits or deletes old sets).
import fs from "node:fs";
import path from "node:path";
import { readSet } from "./build-emoji-set.mjs";

const [setDir, pngDir, setName, title, envFile, outJson] =
  process.argv.slice(2);
if (!outJson)
  throw new Error(
    "usage: publish-emoji-set.mjs <setDir> <pngDir> <setName> <title> <envFile> <outJson>",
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

try {
  await call("getStickerSet", form({ name: setName }));
  throw new Error(`${setName} already exists; publish under a new name`);
} catch (error) {
  if (!/STICKERSET_INVALID|not found/i.test(error.description ?? ""))
    throw error;
}

const { glyphs } = readSet(setDir);
// Telegram associates every custom emoji with a real emoji in its emoji
// presentation form (🗓️, not the text-style 🗓); text symbols get the nearest one.
const STICKER_EMOJI = { "☐": "⬜", "★": "⭐" };
const stickerEmoji = (fallback) => {
  const base = STICKER_EMOJI[fallback] ?? fallback;
  return /^\p{Emoji_Presentation}/u.test(base) || base.includes("️")
    ? base
    : `${base}️`;
};
const sticker = async (glyph, attach, data) => {
  const file = fs.readFileSync(path.join(pngDir, `${glyph.key}.png`));
  data.append(
    attach,
    new Blob([file], { type: "image/png" }),
    `${glyph.key}.png`,
  );
  return {
    sticker: `attach://${attach}`,
    format: "static",
    emoji_list: [stickerEmoji(glyph.fallback)],
  };
};

const first = glyphs.slice(0, 50);
const create = form({
  user_id: String(owner),
  name: setName,
  title,
  sticker_type: "custom_emoji",
});
const stickers = [];
for (const [index, glyph] of first.entries())
  stickers.push(await sticker(glyph, `s${index}`, create));
create.append("stickers", JSON.stringify(stickers));
await call("createNewStickerSet", create);
for (const glyph of glyphs.slice(50)) {
  const data = form({ user_id: String(owner), name: setName });
  data.append("sticker", JSON.stringify(await sticker(glyph, "s0", data)));
  await call("addStickerToSet", data);
}

const set = await call("getStickerSet", form({ name: setName }));
if (set.stickers.length !== glyphs.length)
  throw new Error(
    `expected ${glyphs.length} stickers, got ${set.stickers.length}`,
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
