import { parseTelegramSpoilers } from '@api/telegram/shared/markup/telegram-spoilers';
import { parseTelegramCustomEmojiTokens } from '@api/telegram/shared/markup/telegram-custom-emoji-markup';
import { parseTelegramTableCellMarkup } from '@telegram-system/shared/telegram-table-markup';
import { normalizeTelegramManagedFormattingRuns } from '@telegram-system/shared';

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * The managed editor accepts formatting runs that can overlap (for example an
 * italic run ending inside a link). Telegram's HTML parser requires properly
 * nested tags, so close and reopen intervening tags when a crossing close tag
 * is encountered. This keeps every formatting run visible instead of turning
 * the whole post into a Bot API error.
 */
function normalizeTelegramHtmlTagNesting(html: string) {
  type OpenTag = { name: string; open: string; close: string };
  const stack: OpenTag[] = [];

  return (
    html.replace(
      /<\/?([a-z][a-z0-9-]*)(?:\s[^<>]*?)?\/?\s*>/gi,
      (tag, rawName: string) => {
        const name = rawName.toLowerCase();
        const isClosing = /^<\//.test(tag);
        const isSelfClosing =
          /\/>$/.test(tag) || name === 'br' || name === 'img';
        if (isSelfClosing) return tag;
        if (!isClosing) {
          stack.push({ name, open: tag, close: `</${name}>` });
          return tag;
        }

        const matchingIndex = stack.map((item) => item.name).lastIndexOf(name);
        if (matchingIndex < 0) return '';

        const intervening = stack.splice(matchingIndex + 1);
        const matching = stack.pop();
        stack.push(...intervening);
        return `${intervening
          .slice()
          .reverse()
          .map((item) => item.close)
          .join('')}${matching?.close ?? ''}${intervening
          .map((item) => item.open)
          .join('')}`;
      },
    ) +
    stack
      .slice()
      .reverse()
      .map((item) => item.close)
      .join('')
  );
}

function parseFencedCodeBlock(info: string, lineBreak: string, code: string) {
  const normalizedInfo = info.replace(/\r/g, '');
  const normalizedLineBreak = lineBreak.replace(/\r/g, '\n');
  const normalizedCode = code.replace(/\r/g, '\n');
  const language = normalizedInfo.trim();
  const hasLanguage = language.length > 0;
  return {
    language: hasLanguage ? language : '',
    code: hasLanguage
      ? normalizedCode
      : normalizedInfo
        ? `${normalizedInfo}${normalizedLineBreak}${normalizedCode}`
        : normalizedCode,
  };
}

function convertBlockquotes(value: string) {
  const lines = value.split('\n');
  const output: string[] = [];
  let quoteType: 'regular' | 'expandable' | null = null;
  let quoteLines: string[] = [];

  const flush = () => {
    if (!quoteType) return;
    const attribute = quoteType === 'expandable' ? ' expandable' : '';
    output.push(
      `<blockquote${attribute}>${quoteLines.join('\n')}</blockquote>`,
    );
    quoteType = null;
    quoteLines = [];
  };

  for (const line of lines) {
    const expandable = line.match(/^&gt;&gt;\s?(.*)$/);
    const regular = line.match(/^&gt;\s?(.*)$/);
    const nextType = expandable ? 'expandable' : regular ? 'regular' : null;
    if (!nextType) {
      flush();
      output.push(line);
      continue;
    }
    if (quoteType && quoteType !== nextType) flush();
    quoteType = nextType;
    quoteLines.push((expandable || regular)?.[1] || '');
  }
  flush();
  return output.join('\n');
}

function telegramTableHtml(options: string, body: string, rich = false) {
  const rows = body
    .split('\n')
    .map((row) => row.trim())
    .filter(Boolean)
    .map((row) =>
      row
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((cell) => cell.trim()),
    );
  if (!rows.length) return '';

  if (rich) {
    const hasHeader = /\bheader\b/.test(options);
    const row = (cells: string[], rowIndex: number) =>
      `<tr>${cells
        .map((source) => {
          const cell = parseTelegramTableCellMarkup(source);
          const highlighted = cell.highlight ?? (hasHeader && rowIndex === 0);
          const tag = highlighted ? 'th' : 'td';
          const align = cell.align ? ` align="${cell.align}"` : '';
          return `<${tag}${align}>${telegramMarkupToHtml(cell.text, true)}</${tag}>`;
        })
        .join('')}</tr>`;
    return `<table bordered>${rows.map(row).join('')}</table>`;
  }

  const visibleRows = rows.map((cells) =>
    cells.map((cell) => parseTelegramTableCellMarkup(cell).text),
  );

  // Telegram has no native table entity. Preserve its structure in a monospaced
  // block and make the first row visibly distinct when the editor marks it as
  // a header, instead of publishing the editor's ::: syntax verbatim.
  if (/\bheader\b/.test(options)) {
    const [header, ...content] = visibleRows;
    return `<b>${escapeHtml(header.join(' | '))}</b>${
      content.length
        ? `\n<pre>${escapeHtml(content.map((cells) => cells.join(' | ')).join('\n'))}</pre>`
        : ''
    }`;
  }
  return `<pre>${escapeHtml(visibleRows.map((cells) => cells.join(' | ')).join('\n'))}</pre>`;
}

export function telegramMarkupToHtml(raw: string, rich = false) {
  const tokens: string[] = [];
  const token = (html: string) => {
    const index = tokens.push(html) - 1;
    return `\uE000${index}\uE001`;
  };
  const render = (source: string): string => {
    // The legacy importer wrapped multiline code in escaped inline delimiters.
    // Keep that compatibility while preserving literal inline backticks.
    const normalizedRaw = source
      .replace(/\r\n?/g, '\n')
      .replace(/\\`([^`]*?)\\`/g, (match, code: string) =>
        code.includes('\n') ? `\`\`\`\n${code}\`\`\`` : match,
      );

    // Imported Telegram text is escaped before managed-markup delimiters are
    // added. Resolve those escapes first so literal **, [], ||, and backticks
    // can never be interpreted as formatting on a later publish.
    let value = normalizedRaw
      .replace(/\\([\\`*_[\]()#+~|>:])/g, (_match, literal: string) =>
        token(escapeHtml(literal)),
      )
      .replace(
        /^:::(quote|pullquote)(?:[ \t]+([^\n]*))?\n([\s\S]*?)\n:::/gm,
        (_match, kind: string, options: string, body: string) => {
          const credit = options?.match(/credit="([^"]+)"/)?.[1];
          const richAttribution = credit
            ? `<cite>${escapeHtml(credit)}</cite>`
            : '';
          const fallbackAttribution = credit
            ? `\n<i>— ${escapeHtml(credit)}</i>`
            : '';
          return token(
            kind === 'pullquote'
              ? rich
                ? `<aside>${escapeHtml(body).replace(/\n/g, '<br>')}${richAttribution}</aside>`
                : `<blockquote>${escapeHtml(body).replace(/\n/g, '<br>')}${fallbackAttribution}</blockquote>`
              : `<blockquote>${escapeHtml(body).replace(/\n/g, '<br>')}${rich ? richAttribution : fallbackAttribution}</blockquote>`,
          );
        },
      )
      .replace(
        /```([^\n\r`]*)((?:\r\n|[\n\r])?)([\s\S]*?)```/g,
        (_match, info: string, lineBreak: string, code: string) => {
          const parsed = parseFencedCodeBlock(info, lineBreak, code);
          const languageClass = parsed.language
            ? ` class="language-${escapeHtml(parsed.language)}"`
            : '';
          return token(
            `<pre><code${languageClass}>${escapeHtml(parsed.code)}</code></pre>`,
          );
        },
      );
    value = value.replace(
      /^:::table(?:[ \t]+([^\n]*))?\n([\s\S]*?)\n:::/gm,
      (_match, options: string | undefined, body: string) =>
        token(telegramTableHtml(options || '', body, rich)),
    );
    value = value.replace(
      /^(#{1,6})\s+(.+)$/gm,
      (_match, _marks: string, text: string) =>
        token(
          rich
            ? `<h${_marks.length}>${render(text)}</h${_marks.length}>`
            : `<b>${escapeHtml(text)}</b>`,
        ),
    );
    // Telegram rich messages accept media as standalone blocks. Keep the
    // editor's uploaded-image marker in place instead of treating it as an
    // ordinary link or moving the image before the text at publish time.
    value = value.replace(
      /^!\[[^\]\n]*\]\((https?:\/\/[^\s<>()]+)\)$/gim,
      (source: string, href: string) => {
        try {
          const url = new URL(href);
          if (!url.hostname.includes('.')) return source;
          return token(`<img src="${escapeHtml(url.toString())}"/>`);
        } catch {
          return source;
        }
      },
    );
    // Keep the stored, GPT-readable custom emoji token out of the generic HTML
    // escaping path. GramJS recognizes this Telegram-specific tag and creates a
    // MessageEntityCustomEmoji for its ALT text and 64-bit document ID.
    for (const customEmoji of [
      ...parseTelegramCustomEmojiTokens(value),
    ].reverse()) {
      value =
        value.slice(0, customEmoji.start) +
        token(
          `<tg-emoji emoji-id="${escapeHtml(customEmoji.documentId)}">${escapeHtml(customEmoji.alt)}</tg-emoji>`,
        ) +
        value.slice(customEmoji.end);
    }
    value = value.replace(/`([^`\n]+)`/g, (_match, code: string) =>
      token(`<code>${escapeHtml(code)}</code>`),
    );
    value = value.replace(
      /\[((?:[^\]])+?)\]\(((?:https?:\/\/|tg:\/\/)[^\s<>()]+)\)/gi,
      (_match, label: string, href: string) => {
        try {
          const url = new URL(href);
          const webUrl = url.protocol === 'http:' || url.protocol === 'https:';
          if (
            (!webUrl && url.protocol !== 'tg:') ||
            (webUrl && !url.hostname.includes('.'))
          ) {
            return _match;
          }
          if (url.protocol === 'tg:' && url.hostname === 'time') {
            const unix = url.searchParams.get('unix');
            const format = url.searchParams.get('format') ?? '';
            if (
              !unix ||
              !/^-?\d+$/.test(unix) ||
              !/^(?:r|w?[dD]?[tT]?)$/.test(format)
            ) {
              return _match;
            }
            return token(
              `<tg-time unix="${unix}"${format ? ` format="${format}"` : ''}>${render(label)}</tg-time>`,
            );
          }
          return token(
            `<a href="${escapeHtml(url.toString())}">${render(label)}</a>`,
          );
        } catch {
          return _match;
        }
      },
    );
    value = normalizeTelegramManagedFormattingRuns(value);
    const spoilers = parseTelegramSpoilers(value);
    value = spoilers.text;
    for (const entity of [...spoilers.entities].reverse()) {
      const end = entity.offset + entity.length;
      value = value.slice(0, end) + token('</tg-spoiler>') + value.slice(end);
      value =
        value.slice(0, entity.offset) +
        token('<tg-spoiler>') +
        value.slice(entity.offset);
    }
    value = escapeHtml(value)
      .replace(/\*\*([\s\S]+?)\*\*/g, '<b>$1</b>')
      .replace(/__([\s\S]+?)__/g, '<i>$1</i>')
      .replace(/\+\+([\s\S]+?)\+\+/g, '<u>$1</u>')
      .replace(/~~([\s\S]+?)~~/g, '<s>$1</s>');

    return normalizeTelegramHtmlTagNesting(
      convertBlockquotes(value).replace(
        /\uE000(\d+)\uE001/g,
        (_match, index: string) => tokens[Number(index)] ?? '',
      ),
    );
  };
  return render(raw);
}

/** Native rich-message HTML for Bot API 10.2; standard HTML remains the MTProto fallback. */
export function telegramMarkupToRichHtml(raw: string) {
  return toRichParagraphs(telegramMarkupToHtml(raw, true));
}

/**
 * Rich HTML collapses newlines like a web page does, so text lines need
 * explicit `<p>`/`<br>` tags or the post is published as one solid block.
 */
function toRichParagraphs(html: string) {
  return html
    .split(
      /(<(?:pre|table|aside|blockquote|h[1-6])\b[^>]*>[\s\S]*?<\/(?:pre|table|aside|blockquote|h[1-6])>|<img\b[^>]*\/>)/,
    )
    .map((part, index) => {
      if (index % 2)
        return part.startsWith('<blockquote')
          ? part.replace(/\n/g, '<br>')
          : part;
      if (!part.trim()) return part;
      return paragraphs(part.trim())
        .map((text) => `<p>${text.replace(/\n/g, '<br>')}</p>`)
        .join('');
    })
    .join('');
}

/** Splits on blank lines, keeping formatting that spans them in one block. */
function paragraphs(text: string) {
  const result: string[] = [];
  let open = 0;
  const chunks = text.split(/\n{2,}/);
  // Telegram caps a Rich Message at 500 blocks; `<br>` adds none.
  if (chunks.length > 100) return [text];
  for (const chunk of chunks) {
    if (open > 0) result[result.length - 1] += `\n\n${chunk}`;
    else result.push(chunk);
    for (const [, closing] of chunk.matchAll(/<(\/?)[a-z][^<>]*>/gi))
      open += closing ? -1 : 1;
  }
  return result;
}

export function requiresNativeTelegramRichMessage(raw: string) {
  return /^(?:#{1,6}\s+|:::(?:table|pullquote)(?:\s|$)|!\[[^\]\n]*\]\(https?:\/\/[^\s<>()]+\)$)/m.test(
    raw.replace(/\r\n?/g, '\n'),
  );
}

export function telegramHtmlToMtprotoHtml(html: string) {
  return (
    html
      // GramJS/MTProto currently has no entity for Telegram's newer cite and
      // pull-quote HTML tags. Preserve the author visibly inside a native quote
      // instead of silently dropping it during HTMLParser.parse().
      .replace(/<aside>/gi, '<blockquote>')
      .replace(/<\/aside>/gi, '</blockquote>')
      .replace(/<cite>([\s\S]*?)<\/cite>/gi, '\n<i>— $1</i>')
      // Bot API accepts <ins> and <strike>, GramJS silently drops both.
      .replace(/<(\/?)ins\s*>/gi, '<$1u>')
      .replace(/<(\/?)strike\s*>/gi, '<$1s>')
      .replace(/<\/?tg-spoiler>/g, (tag) =>
        tag.startsWith('</') ? '</spoiler>' : '<spoiler>',
      )
  );
}

/**
 * GramJS treats any MessageEntityTextUrl containing `+` as a user mention
 * while parsing album captions and drops the entity when that lookup fails.
 * Telegram's legacy joinchat URL is equivalent and avoids that parser bug.
 */
export function telegramHtmlToGramJsAlbumHtml(html: string) {
  return telegramHtmlToMtprotoHtml(html).replace(
    /(<a\b[^>]*\bhref=")https:\/\/(?:t\.me|telegram\.me)\/\+([A-Za-z0-9_-]+)(")/gi,
    '$1https://t.me/joinchat/$2$3',
  );
}

/**
 * A stored `formattedHtml` passes validation in any tag spelling, while
 * `telegramHtmlToManagedMarkup` reads only the canonical one. Raw tags left in
 * managed text would be escaped and published literally.
 */
export function telegramFormattedHtmlToManagedMarkup(html: string) {
  const canonical = html
    .replace(
      /<(\/?)([a-z][\w-]*)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>=`]+))?)*)\s*\/?>/gi,
      (_tag, slash: string, name: string, attributes: string) =>
        `<${slash}${name.toLowerCase()}${attributes.replace(
          /\s*=\s*(?:'([^']*)'|([^\s"'<>=`]+))|\s*=\s*(?="")/g,
          (_value, single?: string, bare?: string) =>
            single === undefined && bare === undefined
              ? '='
              : `="${single ?? bare}"`,
        )}>`,
    )
    .replace(/<br>/g, '\n')
    .replace(
      /<span class="(?:tg-)?spoiler">([\s\S]*?)<\/span>/g,
      '<tg-spoiler>$1</tg-spoiler>',
    )
    .replace(
      /<pre(?: (?:language|lang)="([^"]*)")?>(?!<code)([\s\S]*?)<\/pre>/g,
      (_match, language: string | undefined, code: string) =>
        `<pre><code${language ? ` class="language-${language}"` : ''}>${code}</code></pre>`,
    )
    .replace(/<pre [^>]*>/g, '<pre>');
  return telegramHtmlToManagedMarkup(canonical);
}

/**
 * GramJS escapes apostrophes as `&#x27;`. `&amp;` is decoded last so a literal
 * `&amp;#x27;` in a post is decoded exactly once.
 */
export function telegramHtmlToManagedMarkup(html: string) {
  return html
    .replace(
      /<tg-time\s+unix="(-?\d+)"(?:\s+format="(r|w?[dD]?[tT]?)")?>([\s\S]*?)<\/tg-time>/gi,
      (_match, unix: string, format: string | undefined, label: string) =>
        `[${label}](tg://time?unix=${unix}${format ? `&format=${format}` : ''})`,
    )
    .replace(
      /<tg-emoji\s+emoji-id="([0-9]+)">([\s\S]*?)<\/tg-emoji>/gi,
      (_match, documentId: string, alt: string) =>
        `![${alt}](tg://emoji?id=${documentId})`,
    )
    .replace(
      /<pre><code(?: class="language-([^"]+)")?>([\s\S]*?)<\/code><\/pre>/gi,
      (_match, language: string, code: string) =>
        `\`\`\`${language || ''}\n${code}\`\`\``,
    )
    .replace(/<code>([\s\S]*?)<\/code>/gi, (_match, content: string) =>
      /[\r\n]/.test(content)
        ? `\`\`\`\n${content.replace(/\r\n?/g, '\n')}\n\`\`\``
        : `\`${content}\``,
    )
    .replace(/<(?:strong|b)>([\s\S]*?)<\/(?:strong|b)>/gi, '**$1**')
    .replace(/<(?:em|i)>([\s\S]*?)<\/(?:em|i)>/gi, '__$1__')
    .replace(/<(?:u|ins)>([\s\S]*?)<\/(?:u|ins)>/gi, '++$1++')
    .replace(/<(?:s|del|strike)>([\s\S]*?)<\/(?:s|del|strike)>/gi, '~~$1~~')
    .replace(/<tg-spoiler>([\s\S]*?)<\/tg-spoiler>/gi, '||$1||')
    .replace(
      /<a href="([^"]+)">([\s\S]*?)<\/a>/gi,
      (_match, href: string, label: string) =>
        `[${label}](${href.replace(/\(/g, '%28').replace(/\)/g, '%29')})`,
    )
    .replace(
      /<blockquote( expandable)?>([\s\S]*?)<\/blockquote>/gi,
      (_match, expandable: string | undefined, content: string) =>
        content
          .split('\n')
          .map((line: string) => `${expandable ? '>>' : '>'} ${line}`)
          .join('\n'),
    )
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&(?:#x27|#39|apos);/gi, "'")
    .replace(/&amp;/g, '&');
}
