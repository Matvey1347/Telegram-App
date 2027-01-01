import { formatTelegramAiPostingVote } from './telegram-ai-posting-vote-format';
import { normalizeReplacementLink } from '@telegram-system/shared';
import {
  telegramHtmlToManagedMarkup,
  telegramMarkupToHtml,
} from '@api/telegram/shared/markup/telegram-markup';

export const TELEGRAM_AI_POSTING_CAPTION_LIMIT = 900;

type RenderOptions = {
  articleFormat?: boolean;
  ending?: string;
  hashtags?: string;
  singleSourceFooter?: boolean;
  omitEnding?: boolean;
};

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function replaceGeneratedLinks(
  text: string,
  replace: (label: string, url: string | null, markup: string) => string,
): string {
  const opening = /(?<!!)\[([^\[\]\n]+)\]\(/g;
  let output = '';
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = opening.exec(text)) !== null) {
    const start = opening.lastIndex;
    let end = start;
    let depth = 1;
    // A malformed destination ends at whitespace so the surrounding prose survives.
    for (; end < text.length && !/\s/u.test(text[end]); end++) {
      if (text[end] === '(') depth++;
      if (text[end] === ')') depth--;
      if (depth === 0) break;
    }
    const url = depth === 0 ? text.slice(start, end) : null;
    output += text.slice(cursor, match.index);
    cursor = end + Number(depth === 0);
    output += replace(match[1], url, text.slice(match.index, cursor));
    opening.lastIndex = cursor;
  }
  return output + text.slice(cursor);
}

/** The source footer is occasional: about one source in three keeps it. Stable per URL, so re-rendering a draft never toggles it. */
function keepsSourceFooter(url: string) {
  const stable = normalizeReplacementLink(url) ?? url;
  let sum = 0;
  for (const char of stable) sum = (sum + (char.codePointAt(0) ?? 0)) % 997;
  return sum % 3 === 0;
}

/** At most one "🔗 Джерело" line, only for a single cited source; in-text links and photo credits stay. */
export function compactTelegramAiPostingSources(markup: string) {
  const link = /\[[^\]\n]+\]\((https?:\/\/[^\s)]+)\)/giu;
  let listed = false; // inside a "Джерела:" heading followed by link-only lines
  const lines = markup.split('\n').flatMap((line) => {
    const urls = [...line.matchAll(link)].map((match) => match[1]);
    if (/^[ \t]*(?:🔗[ \t]*)?Джерел[оа][ \t]*:?[ \t]*$/iu.test(line)) {
      listed = true;
      return [];
    }
    listed = listed && (!line.trim() || (urls.length > 0 && /^[ \t\d.)•·*🔗|,;:–—-]*$/u.test(line.replace(link, ''))));
    const footer = urls.length > 0 && (listed || /^[ \t]*(?:🔗(?:[ \t]*Джерел[оа][ \t]*:)?|Джерел[оа][ \t]*:)[ \t:·•.,;|–—-]*$/iu.test(line.replace(link, '')));
    return [{ line, urls, footer }];
  });
  if (!lines.some(({ footer }) => footer)) return markup;
  const citedUrls = new Set(lines.flatMap(({ line, urls }) => /^\s*📷/u.test(line) ? [] : urls));
  let renderFooter = citedUrls.size === 1 && keepsSourceFooter([...citedUrls][0]);
  return lines.flatMap(({ line, urls, footer }) => {
    if (!footer) return [line];
    if (!renderFooter) return [];
    renderFooter = false;
    return [`🔗 [Джерело](${urls[0]})`];
  }).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function renderInline(source: string, articleFormat = false, tokens: string[] = []): string {
  const protect = (html: string) => {
    const key = `\uE000${tokens.length}\uE001`;
    tokens.push(html);
    return key;
  };
  let value = source.replace(/<[^>]*>/g, '').replace(
    /(?<![\p{L}\p{N}_])#\p{L}[\p{L}\p{N}_]*(?:['’ʼ][\p{L}\p{N}_]+)+/gu,
    (tag) => tag.replace(/['’ʼ]/gu, ''),
  );
  value = articleFormat
    ? replaceGeneratedLinks(value, (label, rawUrl) => {
        if (!rawUrl || !/^(?:https?|tg):\/\//i.test(rawUrl)) return label;
        try {
          const url = new URL(rawUrl);
          if (!url.hostname || url.username || url.password) return label;
          if (url.protocol === 'tg:') {
            if (url.hostname === 'user' && !/^[1-9]\d*$/.test(url.searchParams.get('id') ?? '')) return label;
            const html = telegramMarkupToHtml(`[${label}](${rawUrl})`);
            return /^<(?:a|tg-time)\b/u.test(html) ? protect(html) : label;
          }
          const normalized = normalizeReplacementLink(url.toString());
          return normalized
            ? protect(`<a href="${escapeHtml(normalized)}">${renderInline(label, true, tokens)}</a>`)
            : label;
        } catch {
          return label;
        }
      })
    : value.replace(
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
  const renderNested = (text: string) => renderInline(text, articleFormat, articleFormat ? tokens : undefined);
  value = value.replace(/\*\*([^*\n]+)\*\*/g, (_match, text: string) =>
    protect(`<b>${renderNested(text)}</b>`),
  );
  value = value.replace(
    /(^|[^\w])_([^_\n]+)_($|[^\w])/g,
    (_match, before: string, text: string, after: string) =>
      `${before}${protect(`<i>${renderNested(text)}</i>`)}${after}`,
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

function renderMarkdownToHtml(input: string, articleFormat: boolean) {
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
      quote.push(renderInline(match[1], articleFormat));
      continue;
    }
    flushQuote();
    if (!line.trim()) {
      if (blocks.length && blocks.at(-1) !== '') blocks.push('');
      continue;
    }
    blocks.push(renderInline(line, articleFormat));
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
    if (visibleText(markup.slice(index)).replace(/[ \t]{2,}/g, ' ').trimEnd() === suffix) return index;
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

export function renderTelegramAiPostingText(
  text: string,
  options: RenderOptions,
) {
  const html = renderMarkdownToHtml(text, options.articleFormat === true);
  let markup = telegramHtmlToManagedMarkup(html)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const ending = options.ending ?? '';
  const endingVisible = visibleText(ending).replace(/[ \t]{2,}/g, ' ').trim();
  if (endingVisible && visibleText(markup).trimEnd().endsWith(endingVisible)) {
    const duplicateStart = visibleSuffixStart(markup, endingVisible);
    if (duplicateStart >= 0) markup = markup.slice(0, duplicateStart).trimEnd();
  }
  if (options.singleSourceFooter) markup = compactTelegramAiPostingSources(markup);
  const extracted = extractHashtags(markup);
  const hashtags = extracted.hashtags;
  markup = extracted.text
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (options.omitEnding && endingVisible) {
    const candidate = hashtags.length ? markup.replace(/\s*\|\s*$/u, '').trimEnd() : markup;
    const duplicateStart = visibleSuffixStart(candidate, endingVisible);
    if (duplicateStart >= 0) markup = candidate.slice(0, duplicateStart).trimEnd();
  }
  markup = formatTelegramAiPostingVote(markup);

  const body =
    options.hashtags === 'start' && hashtags.length
      ? [hashtags.join(' '), markup].filter(Boolean).join('\n\n')
      : markup;
  const outputEnding = options.omitEnding ? '' : ending;
  const inlineEnding = options.hashtags === 'ending_inline' && hashtags.length
    ? [outputEnding, hashtags[0]].filter(Boolean).join(' | ')
    : outputEnding;
  const withEnding = [body, inlineEnding].filter(Boolean).join('\n\n');
  return options.hashtags === 'end' && hashtags.length
    ? [withEnding, hashtags.join(' ')].filter(Boolean).join('\n\n')
    : withEnding;
}

export function validateTelegramAiPostingCaption(
  markup: string,
  ending: string,
  limit = TELEGRAM_AI_POSTING_CAPTION_LIMIT,
) {
  const visible = visibleText(markup).trim();
  const endingText = ending ? visibleText(ending).trim() : '';
  const endingCount = endingText ? visible.split(endingText).length - 1 : 0;
  const errors: string[] = [];
  if (!visible) errors.push('empty');
  if (visible.length > limit) errors.push('length');
  if (endingText && endingCount !== 1) errors.push('ending');
  if (/<\/?[a-z][^>]*>/i.test(markup)) errors.push('unsupported_markup');
  return { valid: errors.length === 0, errors, length: visible.length };
}

function formatArticleAlternatives(body: string) {
  const links: string[] = [];
  const protectedBody = replaceGeneratedLinks(body, (_label, url, markup) => {
    // An unclosed destination can include the separator immediately before option B.
    const separator = url === null && markup.endsWith(';') ? ';' : '';
    const index = links.push(separator ? markup.slice(0, -1) : markup) - 1;
    return `\uE000${index}\uE001${separator}`;
  });
  const opensBold = (option: string) => ((option.match(/\*\*/g)?.length ?? 0) % 2) === 1;
  const alternatives = protectedBody.replace(
    /(?:([:;]|[?!](?=[ \t]*\n))[ \t\n]*|^[ \t]*)((?:\*\*)?[АA](?:\*\*)?)(?:[ \t]+[—–-][ \t]+|[ \t]*\n[ \t]*)([^\n;]+)[;\n][;\n \t]*((?:\*\*)?[БB](?:\*\*)?)(?:[ \t]+[—–-][ \t]+|[ \t]*\n[ \t]*)([^\n]+)/gmu,
    (_pair, before: string | undefined, aLabel: string, a: string, bLabel: string, b: string) => {
      const firstOption = `${aLabel.replace('A', 'А')} — ${a.trimEnd()}`;
      const secondOption = `${bLabel.replace('B', 'Б')} — ${b}`;
      const splitBold = opensBold(firstOption) && opensBold(secondOption) ? '**' : '';
      return `${before ? `${before}\n` : ''}${firstOption}${splitBold}\n${splitBold}${secondOption}`;
    },
  );
  return alternatives.replace(/\uE000(\d+)\uE001/g, (token, index: string) => links[Number(index)] ?? token);
}

export function formatTelegramAiPostingArticle(title: string, text: string) {
  const cleanTitle = telegramAiPostingVisibleText(renderTelegramAiPostingText(title, { articleFormat: true }))
    .replace(/[\s*]+/gu, ' ').trim();
  if (!cleanTitle) return text;

  const normalized = (markup: string) => telegramAiPostingVisibleText(markup)
    .normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const cleanedText = text.replace(/\r\n?/g, '\n').replace(/(?:^|\n)[ \t]*🔗[ \t]+Джерело[ \t]*:?[ \t]*(?=\n|$)/giu, '');
  const [first, ...rest] = cleanedText.split('\n');
  const inline = /^(?:(?<emoji>\p{Extended_Pictographic}\uFE0F?)[ \t]+)?\*\*(?<title>[^*]+[.!?…])\*\*[ \t]+(?<body>\S.*)$/u.exec(first)?.groups;
  const comparableTitle = normalized(cleanTitle);
  const inlineLead = inline && comparableTitle && normalized(renderTelegramAiPostingText(inline.title, { articleFormat: true })) === comparableTitle ? inline : null;
  const openingMarkup = renderTelegramAiPostingText(first, { articleFormat: true });
  const openingHasLink = /<(?:a href=|tg-time\b)/u.test(telegramMarkupToHtml(openingMarkup));
  const duplicateOpening = comparableTitle && !openingHasLink && normalized(openingMarkup) === comparableTitle;
  const body = inlineLead
    ? [inlineLead.body, ...rest].join('\n')
    : duplicateOpening ? rest.join('\n').trimStart() : cleanedText;
  const alternatives = formatArticleAlternatives(body);
  if (inlineLead) {
    return `**${inlineLead.emoji ? `${inlineLead.emoji} ` : ''}${inlineLead.title}** ${alternatives}`;
  }
  return `**${cleanTitle}**\n\n${alternatives}`;
}

export function telegramAiPostingShortenPrompt(
  text: string,
  maxLength: number,
) {
  return `Shorten this post to no more than ${maxLength} visible characters while preserving its facts, meaning, and existing hashtags. Return JSON only: {"text":string}. Do not add a configured ending or new hashtags.\n${text}`;
}
