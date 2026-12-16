# Emoji Style (Telegram custom emoji sets)

Rules for our Telegram custom emoji sets (Nexeloq bot reports and messages,
Groshly bot). One style for every glyph in a set; a glyph that breaks a rule is
redrawn, not kept "for now".

## Look

- **Draw the thing itself, not a tile with the thing inside.** No rounded
  square, circle or any other plate behind a glyph. A check is a check, a
  megaphone is a megaphone.
- **Outline glyph, the same line everywhere.** Lucide-like geometry, the icon
  set the Nexeloq site uses (`lucide-react`, see `BRAND_GUIDE.md`): 24-unit
  grid, round caps and joins, stroke `2.1` units (about 9.5 % of the glyph).
- **One or two soft fills at most.** The main body of a glyph may carry the same
  color at `fill-opacity .24`; small solid dots (eyes, the point of "!") are the
  only solid fills. No gradients, shadows, 3D or glow.
- **One color per glyph,** chosen by meaning from the palette below. No rainbow.
- Glyphs fill the canvas edge to edge (content box 2..22 of the 24 grid), like
  ordinary emoji, so they line up with text.

## Palette

Nexeloq tokens come from `apps/web/src/app/globals.css`.

| Tone      | Color     | Meaning                                                   |
| --------- | --------- | --------------------------------------------------------- |
| `brand`   | `#3B82F6` | default: posts, channels, ads, time, settings, navigation |
| `success` | `#10B981` | done, active, growth, money                               |
| `danger`  | `#F43F5E` | failure, alert, delete, decline                           |
| `warning` | `#F59E0B` | warning, waiting                                          |
| `neutral` | `#94A3B8` | inactive, empty, skipped                                  |

`#3B82F6` is the site's focus blue (`--focus`): the darker `--action` blue
loses contrast on Telegram's night background. Groshly uses one tone, Groshly
green `#3DA35D` (between the app icon's dark green and lime, readable on night
and day backgrounds), with the same line, grid and rules.

## Source and build

- One SVG per glyph: `packages/shared/assets/nexeloq-emoji/<key>.svg`
  (Groshly: `products/finance/assets/emoji/`). Canvas `width/height 100`,
  `viewBox="1 1 22 22"`, color set once on the root `color` attribute, shapes use
  `currentColor`, the stroke settings sit once on the glyph group.
- `manifest.json` next to the SVGs lists the order in the set, the plain emoji
  fallback (also the emoji Telegram associates with the glyph) and the tone.
  Keys and fallbacks are unique.
- `node tools/emoji/build-emoji-set.mjs <setDir> --check` checks the style
  contract (palette, line width, plates, canvas, manifest) and runs in
  `pnpm test:tooling`.
- `node tools/emoji/build-emoji-set.mjs <setDir> <outDir>` renders the 100×100
  PNG files that `uploadStickerFile` takes for static custom emoji, plus
  `preview.png` with every glyph at 100, 64 and 32 px on Telegram's night and
  day backgrounds. Look at the preview before publishing: every glyph must read
  at 32 px.
- No downloaded or generated raster art: the SVGs are the only source.
- Publishing: `node tools/emoji/publish-emoji-set.mjs <setDir> <pngDir> <name>_by_<bot> <title> <envFile> <ids.json>`
  creates a **new** set (it refuses an existing name; old sets are deleted only
  after acceptance). The bot token is read from `<envFile>` inside the process and
  never printed. Copy the ids into `<setDir>/telegram.json` (`{ set, ids }`) and
  run `node tools/emoji/emit-ts.mjs <setDir> <module.ts>`; a test fails when the
  committed module drifts from the SVGs or ids.
- Telegram needs every fallback to be a real emoji in emoji presentation
  (`🗓️`, `⬜`, not `🗓` or `☐`): a `custom_emoji` entity over other text is
  rejected (`ENTITY_TEXT_INVALID`).
- Telegram strips custom emoji from bot messages in **channels** (old and new
  sets alike, checked 2026-12-16); they show in private chats and groups. Channel
  messages therefore rely on the fallback.

## Using a glyph in a message

The meaning → `custom_emoji_id` map lives in one place per product
(`packages/shared/src/nexeloq-icons.ts` for Nexeloq,
`products/finance/api/catalog/groshly-emoji-set.ts` for Groshly). Messages use
the meaning key; the plain fallback emoji stays in the text, so a message still
reads when custom emoji are unavailable.
