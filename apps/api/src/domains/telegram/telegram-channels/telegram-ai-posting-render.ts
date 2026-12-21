import { createHash } from 'node:crypto';
import {
  telegramHtmlToManagedMarkup,
  telegramMarkupToHtml,
} from '@api/telegram/shared/markup/telegram-markup';

export const TELEGRAM_AI_POSTING_CAPTION_LIMIT = 900;

type RenderOptions = {
  ending?: string;
  endingBlocksOnly?: boolean;
  hashtags?: string;
};

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderInline(source: string): string {
  const tokens: string[] = [];
  const protect = (html: string) => {
    const key = `\uE000${tokens.length}\uE001`;
    tokens.push(html);
    return key;
  };
  let value = source.replace(/<[^>]*>/g, '').replace(
    /(?<![\p{L}\p{N}_])#\p{L}[\p{L}\p{N}_]*(?:['’ʼ][\p{L}\p{N}_]+)+/gu,
    (tag) => tag.replace(/['’ʼ]/gu, ''),
  );
  value = value.replace(
    /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,
    (_match, label: string, rawUrl: string) => {
      try {
        const url = new URL(rawUrl);
        if (!url.hostname.includes('.')) return label;
        return protect(
          `<a href="${escapeHtml(url.toString())}">${renderInline(label)}</a>`,
        );
      } catch {
        return label;
      }
    },
  );
  value = value.replace(/(?<![\p{L}\p{N}_])#\p{L}[\p{L}\p{N}_]*/gu, (tag) =>
    protect(escapeHtml(tag.replace(/_+/g, "_").replace(/_$/, ""))),
  );
  value = value.replace(/\*\*([^*\n]+)\*\*/g, (_match, text: string) =>
    protect(`<b>${renderInline(text)}</b>`),
  );
  value = value.replace(
    /(^|[^\w])_([^_\n]+)_($|[^\w])/g,
    (_match, before: string, text: string, after: string) =>
      `${before}${protect(`<i>${renderInline(text)}</i>`)}${after}`,
  );
  value = escapeHtml(value)
    .replace(/`+/g, '')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/(^|\s)#+\s/g, '$1')
    .replace(/(^|\s)[-*+]\s/g, '$1');
  return value.replace(
    /\uE000(\d+)\uE001/g,
    (_match, index: string) => tokens[Number(index)] ?? '',
  );
}

function renderMarkdownToHtml(input: string) {
  const lines = input.replace(/\r\n?/g, '\n').split('\n');
  const blocks: string[] = [];
  let quote: string[] = [];
  const flushQuote = () => {
    if (!quote.length) return;
    blocks.push(`<blockquote>${quote.join('\n')}</blockquote>`);
    quote = [];
  };
  for (const line of lines) {
    const match = line.match(/^\s*>\s?(.*)$/);
    if (match) {
      quote.push(renderInline(match[1]));
      continue;
    }
    flushQuote();
    if (!line.trim()) {
      if (blocks.length && blocks.at(-1) !== '') blocks.push('');
      continue;
    }
    blocks.push(renderInline(line));
  }
  flushQuote();
  return blocks
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function visibleText(markup: string) {
  return telegramMarkupToHtml(markup)
    .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, '$1')
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

export function telegramAiPostingVisibleText(markup: string) {
  return visibleText(markup).trim();
}

function visibleSuffixStart(markup: string, suffix: string) {
  if (!suffix) return -1;
  const minimum = Math.max(0, markup.length - suffix.length * 4 - 32);
  for (let index = minimum; index < markup.length; index++) {
    if (visibleText(markup.slice(index)).trimEnd() === suffix) return index;
  }
  return -1;
}

function extractHashtags(markup: string) {
  const urls = [...markup.matchAll(/https?:\/\/[^\s)\]]+/giu)].map((match) => ({
    start: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
  }));
  const matches = [
    ...markup.matchAll(/(?<![\p{L}\p{N}_])#\p{L}[\p{L}\p{N}_]*/gu),
  ];
  const hashtags: string[] = [];
  const removals: Array<{ start: number; end: number }> = [];
  for (const match of matches) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (urls.some((url) => start >= url.start && start < url.end)) continue;
    hashtags.push(match[0]);
    removals.push({ start, end });
  }
  return {
    hashtags: [...new Set(hashtags)],
    text: removals.reduceRight(
      (text, range) => text.slice(0, range.start) + text.slice(range.end),
      markup,
    ),
  };
}

export const emojiVoteRubric = /(?:дві\s+реакції|две\s+реакции|two\s+(?:emoji\s+)?reactions|обираєте\s+наступну\s+тему)/iu;
export const publicationEmoji = /(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)/gu;

function endingBlockStart(text: string, signature: string) {
  if (!signature) return -1;
  const body = text.endsWith(' |') ? text.slice(0, -2) : text;
  if (body === signature) return 0;
  return body.endsWith(`\n\n${signature}`) ? body.length - signature.length : -1;
}

export function telegramAiPostingAuthoredCharacters(
  markup: string,
  ending = '',
  generatedEmoji?: 'start' | 'end',
) {
  let body = visibleText(markup).trim();
  const signature = visibleText(ending).trim();
  const tag = '#[\\p{L}][\\p{L}\\p{N}_]*';
  const tags = `(?:${tag})(?: +${tag})*`;
  const footer = body.replace(new RegExp(` \\| ${tags}$`, 'u'), ' |');
  const signatureStart = endingBlockStart(footer, signature);
  if (signatureStart >= 0) body = body.slice(0, signatureStart).trimEnd();
  let trailingTags = '';
  if (signatureStart < 0 && signature) {
    const tagBlock = body.match(new RegExp(`\\n\\n${tags}$`, 'u'));
    if (tagBlock?.index !== undefined) {
      const prefix = body.slice(0, tagBlock.index);
      const start = endingBlockStart(prefix, signature);
      if (start >= 0) {
        body = prefix.slice(0, start).trimEnd();
        trailingTags = tagBlock[0];
      }
    }
  }
  if (generatedEmoji) {
    const decoration = generatedEmoji === 'end'
      ? new RegExp(` (?:${publicationEmoji.source})$`, 'u')
      : new RegExp(`^(?:${publicationEmoji.source}) +`, 'u');
    body = body.replace(decoration, '').trim();
  }
  return [...(body + trailingTags).trim()].length;
}

export function telegramAiPostingSourceCharacters(text: string, ending: string) {
  return telegramAiPostingAuthoredCharacters(
    telegramHtmlToManagedMarkup(renderMarkdownToHtml(text)), ending,
  );
}

// Normalize markup before fingerprinting so round-tripping editor syntax preserves provenance.
export function telegramAiPostingTextFingerprint(markup: string) {
  return createHash('sha256').update(telegramAiPostingVisibleText(markup)).digest('hex');
}

export function renderTelegramAiPostingText(
  text: string,
  options: RenderOptions,
) {
  const html = renderMarkdownToHtml(text);
  let markup = telegramHtmlToManagedMarkup(html)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const ending = options.ending ?? '';
  const endingVisible = visibleText(ending).trim();
  if (endingVisible) {
    const markupVisible = visibleText(markup).trimEnd();
    const hasEnding = options.endingBlocksOnly
      ? endingBlockStart(markupVisible, endingVisible) >= 0
      : markupVisible.endsWith(endingVisible);
    if (hasEnding) {
      const duplicateStart = visibleSuffixStart(markup, endingVisible);
      if (duplicateStart >= 0) markup = markup.slice(0, duplicateStart).trimEnd();
    }
  }
  const extracted = extractHashtags(markup);
  const hashtags = extracted.hashtags;
  markup = extracted.text
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const body =
    options.hashtags === 'start' && hashtags.length
      ? [hashtags.join(' '), markup].filter(Boolean).join('\n\n')
      : markup;
  const inlineEnding = options.hashtags === 'ending_inline' && hashtags.length
    ? [ending, hashtags[0]].filter(Boolean).join(' | ')
    : ending;
  const withEnding = [body, inlineEnding].filter(Boolean).join('\n\n');
  return options.hashtags === 'end' && hashtags.length
    ? [withEnding, hashtags.join(' ')].filter(Boolean).join('\n\n')
    : withEnding;
}

export function validateTelegramAiPostingCaption(
  markup: string,
  ending: string,
  limit = TELEGRAM_AI_POSTING_CAPTION_LIMIT,
  endingBlocksOnly = false,
) {
  const visible = visibleText(markup).trim();
  const endingText = ending ? visibleText(ending).trim() : '';
  const segments = endingText
    ? (endingBlocksOnly ? visibleText(extractHashtags(markup).text).trim() : visible).split(endingText)
    : [];
  const endingCount = endingBlocksOnly
    ? segments.slice(1).filter((after, index) =>
        (index === 0 && !segments[index] || segments[index].endsWith('\n\n')) &&
        (!after.trim() || after.startsWith('\n\n') || /^ \|[ \t]*(?:\n\n|$)/u.test(after)),
      ).length
    : segments.length - 1;
  const errors: string[] = [];
  if (!visible) errors.push('empty');
  if (visible.length > limit) errors.push('length');
  if (endingText && endingCount !== 1) errors.push('ending');
  if (/<\/?[a-z][^>]*>/i.test(markup)) errors.push('unsupported_markup');
  return { valid: errors.length === 0, errors, length: visible.length };
}

export function telegramAiPostingShortenPrompt(
  text: string,
  maxLength: number,
) {
  return `Shorten this post to no more than ${maxLength} visible characters while preserving its facts, meaning, and existing hashtags. Return JSON only: {"text":string}. Do not add a configured ending or new hashtags.\n${text}`;
}
