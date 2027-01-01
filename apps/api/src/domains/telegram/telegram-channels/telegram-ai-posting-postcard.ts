import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse, type Font } from 'opentype.js';
import sharp from 'sharp';
import { telegramAiPostingWatermarkBounds } from './telegram-ai-posting-image-reference';
import { telegramAiPostingVisibleText } from './telegram-ai-posting-render';

import { telegramAiPostingPostcardProfile } from './telegram-channel-postcard-profile';
export { telegramAiPostingPostcardProfile } from './telegram-channel-postcard-profile';

export type PostcardLettering = {
  wish: string;
  profile: NonNullable<ReturnType<typeof telegramAiPostingPostcardProfile>>;
  ordinal: number;
  letteringMode?: 'overlay';
  /** A style from the channel library (media preference with a generation brief) sets medium, palette and lettering. */
  styled?: boolean;
  /** The card may go out in any month: the built-in scenes lose their seasonal details. */
  undated?: boolean;
  watermark?: { sizePercent?: number; xPercent?: number; yPercent?: number };
};

// Real channel posts: 72% portrait, 21% square, 7% landscape (task 191).
const lovedImageSizes = [
  '1024x1536', '1024x1536', '1024x1024', '1024x1536', '1024x1536',
  '1536x1024', '1024x1536', '1024x1536', '1024x1024', '1024x1536',
] as const;

export function postcardImageSize(card: PostcardLettering) {
  return card.profile === 'loved' || (card.profile === 'daily' && card.styled)
    ? lovedImageSizes[card.ordinal % lovedImageSizes.length]
    : card.ordinal % 4 === 3 ? '1024x1024' : '1024x1536';
}

function darkInk(card: PostcardLettering) {
  return card.profile === 'loved' && card.ordinal % 4 < 2;
}

export function usesEmbeddedPostcardGreeting(card?: PostcardLettering) {
  return Boolean(card) && card!.letteringMode !== 'overlay' &&
    (card!.profile === 'loved' || (card!.profile === 'daily' && card!.styled === true));
}

/**
 * A styled daily card is lettered by the image model in the typeface, colour and place its visual direction names,
 * so it gets no fixed lettering band (that sameness is what the shared overlay produced).
 */
function freeLettering(card: PostcardLettering) {
  return card.profile === 'daily' && usesEmbeddedPostcardGreeting(card);
}

function letteringLayout(card: PostcardLettering, width: number, height: number) {
  const margins = { top: height * 0.065, bottom: height * 0.065 };
  const watermark = card.watermark && telegramAiPostingWatermarkBounds(
    width, height, card.watermark.sizePercent, card.watermark.xPercent, card.watermark.yPercent,
  );
  if (watermark) {
    const gap = Math.min(width, height) * 0.035;
    if (watermark.top + watermark.ringSize / 2 < height / 2) {
      margins.top = Math.max(margins.top, watermark.top + watermark.ringSize + gap);
    } else {
      margins.bottom = Math.max(margins.bottom, height - watermark.top + gap);
    }
  }
  const preferred = card.ordinal % 2 === 0 ? 'top' : 'bottom';
  const edge = margins[preferred] <= height * 0.34 ? preferred : preferred === 'top' ? 'bottom' : 'top';
  const available = height - margins.top - margins.bottom;
  return { edge, inset: margins[edge], band: Math.min(height * 0.35, available), watermark };
}

function letteringZone(card: PostcardLettering) {
  const [width, height] = postcardImageSize(card).split('x').map(Number);
  const { edge, inset, band, watermark } = letteringLayout(card, width, height);
  const percent = (value: number, total: number) => Math.round(100 * value / total);
  if (freeLettering(card)) {
    return [
      'the lettering placement named by the selected visual direction (any part of the card, not a fixed band), with strong contrast behind every letter and no letters over faces or the main subject',
      watermark && `Reserve a separate empty area for the channel watermark, positioned ${percent(watermark.left, width)}% from the left and ${percent(watermark.top, height)}% from the top, ${percent(watermark.ringSize, width)}% wide and ${percent(watermark.ringSize, height)}% tall. Leave a clear gap around it. The app adds the watermark later.`,
    ].filter(Boolean).join('. ');
  }
  return [
    `a quiet lettering band starting ${percent(inset, height)}% in from the ${edge} edge, extending up to another ${percent(band, height)}% towards the center`,
    watermark && `Reserve a separate empty area for the channel watermark, positioned ${percent(watermark.left, width)}% from the left and ${percent(watermark.top, height)}% from the top, ${percent(watermark.ringSize, width)}% wide and ${percent(watermark.ringSize, height)}% tall. Leave a clear gap around it. The app adds the watermark later.`,
  ].filter(Boolean).join('. ');
}

export function postcardOccasionScene(card?: PostcardLettering) {
  if (card?.profile !== 'loved') return undefined;
  if (/микола[йяює]/iu.test(card.wish)) {
    return 'Show Saint Nicholas bringing a gift in a clear, uncluttered scene. Confine the figure, face, mitre, staff, child and lantern to the illustration outside the lettering band. Give the entire lettering band its own quiet, even background with open margins.';
  }
  if (/добраніч|(?:^|\s)ніч(?:\s|[!.])|снів|сном/iu.test(card.wish)) {
    return `Show a night scene: a big glowing moon and stars, a sleepy animal, a lantern, ${card.undated ? '' : 'snowy or '}moonlit rooftops or a dreamy sky. Keep any bed clear of unrelated props. Exclude pears, other fruit and food from the entire scene.`;
  }
  return undefined;
}

const lovedSceneRule = 'Every prominent object must support the greeting or belong naturally in the scene. Reject unrelated fruit or oversized props on a bed or pillow. For Saint Nicholas keep the greeting clear of the face, mitre, staff and lantern.';

export function postcardArtDirection(card: PostcardLettering) {
  const fits = card.undated ? 'fits the greeting' : 'fits the greeting and season';
  if (card.styled)
    return `Make a Ukrainian greeting card (листівка) people forward to family in Telegram. Render it strictly in the selected visual direction: its medium, palette, lighting, composition and typography outrank any default greeting-card look. Use one clear focal subject that ${fits}.`;
  return card.profile === 'daily'
    ? `Expressive, richly detailed folk or storybook imagery, with a strong focal subject. For night use a luminous moon, stars or an endearing animal against deep indigo. For mornings or daytime use ${card.undated ? 'a sunny window, a teapot or a playful animal' : 'vivid seasonal foliage, berries, a flower garden or a playful animal'}. Use ornamental gold or blue accents only when they belong to the occasion.`
    : `Make a classic Ukrainian greeting card (листівка) of the kind people forward to family in Telegram: a luminous, saturated, richly detailed digital painting or glossy photo-illustration with warm glowing light, soft bokeh, sparkles${card.undated ? '' : ' or snowflakes'} and a cosy, magical mood. Use one charming focal subject that ${fits}, following the selected visual direction. Avoid muted documentary photography, flat minimal graphics and dark, empty frames.`;
}

function postcardLetteringStyle(card: PostcardLettering) {
  if (card.styled)
    return 'Letter it in the typeface, colour and placement named by the selected visual direction, as large display lettering spanning most of the card width.';
  const generic = 'Design expressive lettering that fits the visual medium, such as bold hand lettering, calligraphy or display serif.';
  return card.profile === 'loved'
    ? `${generic} Make it decorative greeting-card lettering: flowing white or cream calligraphy script with a soft dark shadow or glow, or ornate bold display letters with a thin contrasting outline, spanning most of the card width.`
    : generic;
}

export function postcardGenerationInstruction(card: PostcardLettering) {
  const embedded = usesEmbeddedPostcardGreeting(card);
  return [
    'Create original full-bleed art for a Ukrainian Telegram greeting card. ' + postcardArtDirection(card),
    card.profile === 'loved' && lovedSceneRule,
    postcardOccasionScene(card),
    embedded
      ? `Render exactly this Ukrainian greeting once as part of the finished illustration: ${JSON.stringify(card.wish)}. Preserve spelling, apostrophes and punctuation. ${postcardLetteringStyle(card)} Use large strokes and natural line breaks that read clearly in a phone-sized Telegram preview. This greeting is the only visible text.`
      : 'Produce artwork without letters. The app will add large lettering separately.',
    freeLettering(card)
      ? `Use ${letteringZone(card)}. Keep the main subject and important details clear of the letters.`
      : `Use ${letteringZone(card)}. Keep the main subject and important details outside the lettering band. Use strong, uniform contrast behind the full greeting; integrate the space using paper, sky, a solid field or soft light as appropriate.`,
    !embedded && `Prepare the lettering band for ${darkInk(card) ? 'dark ink over a naturally pale area' : 'warm ivory lettering over a naturally dark area'}.`,
    'Show the specific occasion through tangible visual details. Keep night motifs for night greetings. Include a cup only if integral to the requested scene. Omit logos, signatures, borders and watermarks.',
  ].filter(Boolean).join(' ');
}

export function postcardWish(value: string) {
  return value.replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\u200D]/gu, '')
    .replace(/\s+/gu, ' ').trim();
}

export function validPostcardWish(value: string) {
  return value.length >= 5 && value.length <= 120 &&
    /[а-яіїєґ]/iu.test(value) && !/[a-zыэъё]/iu.test(value);
}

const fontPaths = ['dist/assets', 'src/assets', 'apps/api/dist/assets', 'apps/api/src/assets'];
let postcardFont: Font | undefined;

function loadPostcardFont() {
  if (postcardFont) return postcardFont;
  const fontfile = fontPaths.map((path) => resolve(path, 'postcards/Lora.ttf')).find(existsSync);
  if (!fontfile) throw new Error('AI_POSTING_POSTCARD_FONT_UNAVAILABLE');
  const bytes = Uint8Array.from(readFileSync(fontfile));
  postcardFont = parse(bytes.buffer);
  return postcardFont;
}

function wrapWish(wish: string, font: Font, maxWidth: number, size: number) {
  const lines: string[] = [];
  let line = '';
  for (const word of wish.split(/\s+/u)) {
    const next = line ? `${line} ${word}` : word;
    if (line && font.getAdvanceWidth(next, size) > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  return [...lines, line];
}

export async function letterTelegramAiPostingPostcard(bytes: Buffer, card: PostcardLettering) {
  const { data, info: { width, height } } = await sharp(bytes, { limitInputPixels: 40_000_000 })
    .rotate().resize({ width: 1536, height: 1536, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#fff' }).toBuffer({ resolveWithObject: true });
  const font = loadPostcardFont();
  const { edge, inset, band } = letteringLayout(card, width, height);
  const top = edge === 'top';
  const maxWidth = width * 0.86;
  let min = 1;
  let max = Math.round(width * 0.088);
  while (min < max) {
    const size = Math.ceil((min + max) / 2);
    const lines = wrapWish(card.wish, font, maxWidth, size);
    const fits = lines.length * size * 1.15 <= band &&
      lines.every((line) => font.getAdvanceWidth(line, size) <= maxWidth);
    if (fits) min = size;
    else max = size - 1;
  }
  const size = min;
  const lines = wrapWish(card.wish, font, maxWidth, size);
  const lineHeight = size * 1.15;
  const textHeight = lines.length * lineHeight;
  const bandHeight = Math.min(height, inset + textHeight + size * 0.7);
  const baseline = (top ? inset : height - inset - textHeight) + size * 0.9;
  const lettering = lines.map((line, index) => {
    const left = (width - font.getAdvanceWidth(line, size)) / 2;
    return font.getPath(line, left, baseline + index * lineHeight, size).toSVG(2);
  }).join('');
  const shade = darkInk(card) ? '#fff7e6' : '#120f16';
  const ink = darkInk(card) ? '#281c29' : '#fff5dc';
  const hold = Math.min(1, (inset + textHeight) / bandHeight);
  const overlay = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><linearGradient id="shade" x1="0" x2="0" y1="${top ? 0 : 1}" y2="${top ? 1 : 0}"><stop stop-color="${shade}" stop-opacity=".85"/><stop offset="${hold}" stop-color="${shade}" stop-opacity=".85"/><stop offset="1" stop-color="${shade}" stop-opacity="0"/></linearGradient></defs><rect y="${top ? 0 : height - bandHeight}" width="${width}" height="${bandHeight}" fill="url(#shade)"/><g fill="${ink}">${lettering}</g></svg>`);
  return sharp(data).composite([{ input: overlay }]).jpeg({ quality: 94, chromaSubsampling: '4:4:4' }).toBuffer();
}

export function postcardLettering(title: string | null | undefined, wish: string | undefined, ordinal: number, styled = false): PostcardLettering | undefined {
  const profile = telegramAiPostingPostcardProfile(title);
  return profile && wish && validPostcardWish(wish) ? { profile, wish, ordinal, ...(styled ? { styled } : {}) } : undefined;
}

export function postcardReviewInstruction(card: PostcardLettering, topic: string, embedded = false) {
  return [
    `Evaluate the artwork for a Ukrainian greeting card about ${topic}.`,
    card.profile === 'loved' && lovedSceneRule,
    postcardOccasionScene(card),
    'Inspect what is actually visible. Reject the candidate immediately if it violates any required scene exclusion.',
    freeLettering(card)
      ? `Accept only a sharp, coherent scene with a relevant subject and ${letteringZone(card)}. Every letter must stay clear of faces, characters and important objects and read well on its background.`
      : `Accept only a sharp, coherent scene with a relevant subject and ${letteringZone(card)}. The whole lettering band must have an even, low-detail background and be fully clear of faces, characters, and important objects.`,
    embedded
      ? `Accept only if the greeting reads exactly ${JSON.stringify(card.wish)} and every line is large, clear and well contrasted at phone size. Reject merged strokes, text over faces or important details, and text inside the reserved watermark area. Transcribe the actual greeting into visibleGreeting and set embeddedGreeting true when lettering is visible.`
      : 'Reject existing text. For blank artwork explicitly return embeddedGreeting false and visibleGreeting "".',
    'Reject watermarks, unrelated scenes, distracting visual clutter and obvious visual artifacts. In candidateObservation describe the visible subject. If nothing qualifies, return candidateIndex 0.',
  ].filter(Boolean).join(' ');
}

export function matchesEmbeddedPostcardGreeting(verdict: Record<string, unknown> | null, wish: string) {
  const normalize = (text: string) => text.normalize('NFC').replace(/\s+/gu, ' ').trim();
  return verdict?.embeddedGreeting === true && typeof verdict.visibleGreeting === 'string' &&
    normalize(verdict.visibleGreeting) === normalize(wish);
}

export function isUnletteredPostcard(verdict: Record<string, unknown> | null) {
  return verdict?.embeddedGreeting === false && verdict.visibleGreeting === '';
}

export function readStoredPostcardLettering(
  title: string | null | undefined,
  item: { text: string; cardWish?: string; postcardOrdinal?: number; publicationIndex?: number },
  index: number,
  styled = false,
) {
  if (!telegramAiPostingPostcardProfile(title)) return undefined;
  const firstLine = telegramAiPostingVisibleText(item.text).split(/\r?\n/u).find((line) => line.trim()) ?? '';
  return postcardLettering(title, item.cardWish ?? postcardWish(firstLine), item.postcardOrdinal ?? item.publicationIndex ?? index, styled);
}
