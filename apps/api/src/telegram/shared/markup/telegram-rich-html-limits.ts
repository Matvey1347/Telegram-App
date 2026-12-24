import { parseTelegramHtml } from './telegram-html-parser';

const blockTags = /^(?:aside|blockquote|h[1-6]|img|p|pre|table|tr)$/;

/** Counts the blocks emitted by telegramMarkupToRichHtml, including attached photos. */
export function fitsTelegramRichHtmlLimits(html: string) {
  let blocks = 0;
  let depth = 0;
  let photos = 0;
  let columns = 0;
  // Root and block quotations turn inline text into paragraph blocks.
  // Other blocks and quote credits hold inline text without another block.
  const paragraphs: (boolean | null)[] = [false];

  for (const [part, closing, tag] of html.matchAll(
    /<(\/?)([a-z][a-z0-9-]*)(?:\s[^<>]*?)?\/?>|[^<]+/g,
  )) {
    if (!tag) {
      if (paragraphs.at(-1) === false && part.trim()) {
        paragraphs[paragraphs.length - 1] = true;
        if (++blocks > 500) return false;
      }
      continue;
    }

    const isBlock = blockTags.test(tag);
    const hasTextScope = isBlock || tag === 'cite';
    if (closing) {
      depth--;
      if (hasTextScope) paragraphs.pop();
      continue;
    }

    if (isBlock) {
      if (paragraphs.at(-1) !== null) paragraphs[paragraphs.length - 1] = false;
      if (++blocks > 500) return false;
    }
    if (tag === 'tr') columns = 0;
    if ((tag === 'td' || tag === 'th') && ++columns > 20) return false;
    if (tag === 'img' && ++photos > 50) return false;
    const insideImplicitParagraph = !hasTextScope && paragraphs.at(-1) !== null;
    if (tag !== 'br' && depth + Number(insideImplicitParagraph) >= 16)
      return false;
    if (tag !== 'img' && tag !== 'br') {
      depth++;
      if (hasTextScope) paragraphs.push(tag === 'blockquote' ? false : null);
    }
  }

  const [text] = parseTelegramHtml(html);
  return [...text].length <= 32_768;
}
