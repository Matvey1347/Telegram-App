import { Api } from 'telegram';
import { HTMLParser } from 'telegram/extensions/html';
import { parseTelegramSpoilers } from '@api/telegram/shared/markup/telegram-spoilers';
import { fitsTelegramRichHtmlLimits } from './telegram-rich-html-limits';
import {
  telegramHtmlToGramJsAlbumHtml,
  telegramHtmlToManagedMarkup,
  telegramHtmlToMtprotoHtml,
  telegramMarkupToHtml,
  telegramMarkupToRichHtml,
  telegramMarkupToLegacyRichHtml,
  requiresNativeTelegramRichMessage,
} from '@api/telegram/shared/markup/telegram-markup';

describe('Telegram Rich HTML limits', () => {
  it.each([
    ['text length', 'a'.repeat(32_769)],
    ['nesting depth', `${'<b>'.repeat(17)}text${'</b>'.repeat(17)}`],
    ['photo count', '<img src="https://example.com/photo.jpg"/>'.repeat(51)],
    ['table columns', `<table><tr>${'<td>cell</td>'.repeat(21)}</tr></table>`],
  ])('rejects rendered HTML beyond the %s limit', (_limit, html) => {
    expect(fitsTelegramRichHtmlLimits(html)).toBe(false);
  });
});

describe('telegramMarkupToRichHtml line breaks', () => {
  it('reconstructs the previous renderer exactly for an existing send journal', () => {
    expect(
      telegramMarkupToLegacyRichHtml('First\nsecond\n\n**Third**\n\n> a\n> b'),
    ).toBe(
      '<p>First<br>second</p><p><b>Third</b></p><blockquote>a<br>b</blockquote>',
    );
  });
  it('keeps a visible empty line before a long photo post ending', () => {
    expect(
      telegramMarkupToRichHtml(
        'First paragraph\n\n**Second paragraph**\n\n![✨](tg://emoji?id=5213306719215577669) [Ending](https://example.com)',
      ),
    ).toBe(
      '<p>First paragraph</p><p>⠀</p><p><b>Second paragraph</b></p><p>⠀</p><p><tg-emoji emoji-id="5213306719215577669">✨</tg-emoji> <a href="https://example.com/">Ending</a></p>',
    );
  });
  it('keeps blank lines around a quotation and before the ending', () => {
    expect(telegramMarkupToRichHtml('Start\n\n> Quote\n\nEnd')).toBe(
      '<p>Start</p><p>⠀</p><blockquote>Quote</blockquote><p>⠀</p><p>End</p>',
    );
  });
  it('keeps paragraphs and single line breaks of a long photo post', () => {
    expect(
      telegramMarkupToRichHtml('First\nsecond\n\n**Third**\n\n> a\n> b'),
    ).toBe(
      '<p>First<br>second</p><p>⠀</p><p><b>Third</b></p><p>⠀</p><blockquote>a<br>b</blockquote>',
    );
    expect(telegramMarkupToRichHtml('**a\n\nb**')).toBe(
      '<p><b>a<br>⠀<br>b</b></p>',
    );
    expect(
      telegramMarkupToRichHtml(Array(500).fill('a').join('\n\n')).match(/<p>/g),
    ).toHaveLength(1);
  });
});

describe('telegramMarkupToHtml', () => {
  it('keeps multiline Telegram code as a fenced block instead of invalid inline backticks', () => {
    expect(telegramHtmlToManagedMarkup('<code>first\nsecond</code>')).toBe(
      '```\nfirst\nsecond\n```',
    );
  });

  it('restores legacy escaped code delimiters instead of publishing literal backticks', () => {
    expect(telegramMarkupToHtml('‼️\\`first\nsecond\\`')).toBe(
      '‼️<pre><code>first\nsecond</code></pre>',
    );
  });

  it('does not expose duplicate or touching imported formatting delimiters', () => {
    expect(
      telegramMarkupToHtml(
        '🔮****[СЕВЕР\\|Цинічний Мольфар](https://t.me/example)****\n**Перший рядок\nдругий рядок**',
      ),
    ).toBe(
      '🔮<b><a href="https://t.me/example">СЕВЕР|Цинічний Мольфар</a></b>\n<b>Перший рядок\nдругий рядок</b>',
    );
  });

  it('uses native rich message HTML for pull quotes and a visible fallback elsewhere', () => {
    expect(telegramMarkupToHtml(':::quote credit="Ada"\nQuote\n:::')).toBe(
      '<blockquote>Quote\n<i>— Ada</i></blockquote>',
    );
    expect(telegramMarkupToHtml(':::pullquote credit="Ada"\nQuote\n:::')).toBe(
      '<blockquote>Quote\n<i>— Ada</i></blockquote>',
    );
    expect(
      telegramMarkupToRichHtml(':::pullquote credit="Ada"\nQuote\n:::'),
    ).toBe('<aside>Quote<cite>Ada</cite></aside>');
    expect(requiresNativeTelegramRichMessage(':::pullquote\nQuote\n:::')).toBe(
      true,
    );
    expect(
      telegramHtmlToMtprotoHtml('<aside>Quote<cite>Ada</cite></aside>'),
    ).toBe('<blockquote>Quote\n<i>— Ada</i></blockquote>');
  });
  it('keeps consecutive pull quotes as separate rich blocks, including a credit', () => {
    expect(
      telegramMarkupToRichHtml(
        ':::pullquote\nFirst\n:::\n\n:::pullquote credit="Ada"\nSecond\n:::',
      ),
    ).toBe('<aside>First</aside><p>⠀</p><aside>Second<cite>Ada</cite></aside>');
  });
  it('renders editor headings and tables without publishing their source syntax', () => {
    expect(
      telegramMarkupToHtml(
        '## Section\n\n:::table header\n| Header 1 | Header 2 |\n| Cell 1 | Cell 2 |\n:::\n\n###### Footnote',
      ),
    ).toBe(
      '<b>Section</b>\n\n<b>Header 1 | Header 2</b>\n<pre>Cell 1 | Cell 2</pre>\n\n<b>Footnote</b>',
    );
  });
  it('renders headings and tables as native rich-message HTML', () => {
    expect(
      telegramMarkupToRichHtml(
        '# Section\n\n:::table header\n| Header 1 | Header 2 |\n| Cell 1 | Cell 2 |\n:::',
      ),
    ).toBe(
      '<h1>Section</h1><p>⠀</p><table bordered><tr><th>Header 1</th><th>Header 2</th></tr><tr><td>Cell 1</td><td>Cell 2</td></tr></table>',
    );
  });
  it('keeps inline formatting and premium emoji inside native table cells', () => {
    expect(
      telegramMarkupToRichHtml(
        ':::table header\n| ![🧩](tg://emoji?id=5213306719215577669) **Header 1** | Header 2 |\n| Cell 1 | Cell 2 |\n:::',
      ),
    ).toBe(
      '<table bordered><tr><th><tg-emoji emoji-id="5213306719215577669">🧩</tg-emoji> <b>Header 1</b></th><th>Header 2</th></tr><tr><td>Cell 1</td><td>Cell 2</td></tr></table>',
    );
  });
  it('publishes per-cell highlighting and alignment as native table attributes', () => {
    expect(
      telegramMarkupToRichHtml(
        ':::table header\n| {{cell align=left highlight=false}}Plain | {{cell align=center}}Header |\n| {{cell highlight=true align=right}}Total | Value |\n:::',
      ),
    ).toBe(
      '<table bordered><tr><td align="left">Plain</td><th align="center">Header</th></tr><tr><th align="right">Total</th><td>Value</td></tr></table>',
    );
  });
  it('detects only markup that requires Bot API native rich messages', () => {
    expect(requiresNativeTelegramRichMessage('# Heading')).toBe(true);
    expect(
      requiresNativeTelegramRichMessage(':::table header\n| A | B |\n:::'),
    ).toBe(true);
    expect(requiresNativeTelegramRichMessage('**ordinary bold**')).toBe(false);
  });
  it('keeps an uploaded image at its standalone position in a native rich message', () => {
    const source =
      'Before image\n\n![Image](https://cdn.example.test/image.png)\n\nAfter image';
    expect(requiresNativeTelegramRichMessage(source)).toBe(true);
    expect(telegramMarkupToRichHtml(source)).toBe(
      '<p>Before image</p><p>⠀</p><img src="https://cdn.example.test/image.png"/><p>⠀</p><p>After image</p>',
    );
  });
  it('renders the reported combined rich post without leaking source directives', () => {
    const source = [
      ':::pullquote',
      'Выносная цитата',
      ':::',
      '',
      ':::pullquote credit="тест"',
      'Выносная цитата',
      ':::',
      '',
      '# Цитата',
      '###### Цитата',
      '',
      ':::table header',
      '| Заголовок 1 | Заголовок 2 |',
      '| Ячейка 1 | Ячейка 2 |',
      ':::',
      '',
      '[тест 1](https://t.me/c/3988203250/2)',
    ].join('\n');

    const richHtml = telegramMarkupToRichHtml(source);
    expect(requiresNativeTelegramRichMessage(source)).toBe(true);
    expect(richHtml).toContain('<aside>Выносная цитата</aside>');
    expect(richHtml).toContain(
      '<aside>Выносная цитата<cite>тест</cite></aside>',
    );
    expect(richHtml).toContain('<h1>Цитата</h1>');
    expect(richHtml).toContain('<h6>Цитата</h6>');
    expect(richHtml).toContain(
      '<table bordered><tr><th>Заголовок 1</th><th>Заголовок 2</th></tr><tr><td>Ячейка 1</td><td>Ячейка 2</td></tr></table>',
    );
    expect(richHtml).toContain(
      '<a href="https://t.me/c/3988203250/2">тест 1</a>',
    );
    expect(richHtml).not.toContain(':::');
  });
  it('does not convert unresolved internal post links', () => {
    expect(telegramMarkupToHtml('[Post](tg-post:post_1)')).toBe(
      '[Post](tg-post:post_1)',
    );
  });

  it('converts supported formatting and escapes user html', () => {
    expect(
      telegramMarkupToHtml(
        '**bold** __italic__ ~~old~~ ||secret|| `x < y` <script>',
      ),
    ).toBe(
      '<b>bold</b> <i>italic</i> <s>old</s> <tg-spoiler>secret</tg-spoiler> <code>x &lt; y</code> &lt;script&gt;',
    );
  });

  it('converts fenced code blocks', () => {
    expect(telegramMarkupToHtml('```js\nconst x = 1 < 2\n```')).toBe(
      '<pre><code class="language-js">const x = 1 &lt; 2\n</code></pre>',
    );
  });

  it('converts fenced code blocks with a Cyrillic copy label', () => {
    expect(telegramMarkupToHtml('```ц2увкае\ncode block\n```')).toBe(
      '<pre><code class="language-ц2увкае">code block\n</code></pre>',
    );
  });

  it('keeps the default copy label when fenced code block has no header', () => {
    expect(telegramMarkupToHtml('```\ncode block\n```')).toBe(
      '<pre><code>code block\n</code></pre>',
    );
  });

  it('treats same-line fenced text with spaces as a code block label', () => {
    expect(
      telegramMarkupToHtml(
        '```немає чужого бренду\n→ менша брендова націнка\n```',
      ),
    ).toBe(
      '<pre><code class="language-немає чужого бренду">→ менша брендова націнка\n</code></pre>',
    );
  });

  it('converts fenced code blocks with Windows line endings', () => {
    expect(
      telegramMarkupToHtml('```сделка\r\nубрать слабый актив\r\n```'),
    ).toBe(
      '<pre><code class="language-сделка">убрать слабый актив\n</code></pre>',
    );
  });

  it('converts markdown links to safe Telegram HTML links', () => {
    expect(
      telegramMarkupToHtml(
        'Открой [мой сайт](https://example.com) и [страницу](https://example.com/a?x=1&y=2)',
      ),
    ).toBe(
      'Открой <a href="https://example.com/">мой сайт</a> и <a href="https://example.com/a?x=1&amp;y=2">страницу</a>',
    );
  });

  it('renders formatting nested inside forwarded Telegram links', () => {
    expect(
      telegramMarkupToHtml('[**Bold channel**](https://t.me/bold_channel)'),
    ).toBe('<a href="https://t.me/bold_channel"><b>Bold channel</b></a>');
  });

  it('round-trips current Telegram date-time entities', () => {
    const html =
      '<tg-time unix="1700086400" format="wDT">Tomorrow at 10:00</tg-time>';
    const managed = telegramHtmlToManagedMarkup(html);

    expect(managed).toBe(
      '[Tomorrow at 10:00](tg://time?unix=1700086400&format=wDT)',
    );
    expect(telegramMarkupToHtml(managed)).toBe(html);
  });

  it('round-trips Telegram text mentions and expandable blockquotes', () => {
    const managed = telegramHtmlToManagedMarkup(
      '<a href="tg://user?id=42">Ada</a>\n<blockquote expandable>Hidden\nDetails</blockquote>',
    );

    expect(managed).toBe('[Ada](tg://user?id=42)\n>> Hidden\n>> Details');
    expect(telegramMarkupToHtml(managed)).toBe(
      '<a href="tg://user?id=42">Ada</a>\n<blockquote expandable>Hidden\nDetails</blockquote>',
    );
  });

  it('does not create links for unsafe protocols or markup inside code', () => {
    expect(
      telegramMarkupToHtml(
        '[unsafe](javascript:alert(1)) `[code](https://example.com)`',
      ),
    ).toBe(
      '[unsafe](javascript:alert(1)) <code>[code](https://example.com)</code>',
    );
  });

  it('does not create a Telegram link for an incomplete hostname', () => {
    expect(telegramMarkupToHtml('[site](https://invalid)')).toBe(
      '[site](https://invalid)',
    );
  });

  it('supports underline and nested formatting', () => {
    expect(telegramMarkupToHtml('**__++~~||formatted||~~++__**')).toBe(
      '<b><i><u><s><tg-spoiler>formatted</tg-spoiler></s></u></i></b>',
    );
  });

  it('keeps overlapping link and italic formatting valid for the Bot API', () => {
    const html = telegramMarkupToHtml(
      '**__Підпишись зараз [на__ «Де гроші](https://t.me/example)**?»**__, щоб у 2026 році кардинально змінити своє життя на краще!__**',
    );

    expect(html).toBe(
      '<b><i>Підпишись зараз <a href="https://t.me/example">на__ «Де гроші</a></i></b><i>?»<b></b></i><b>, щоб у 2026 році кардинально змінити своє життя на краще!__</b>',
    );
    expect(() => HTMLParser.parse(html)).not.toThrow();
  });

  it('converts regular and expandable quote blocks', () => {
    expect(
      telegramMarkupToHtml(
        '> First line\n> **Second line**\n\n>> Hidden first\n>> Hidden second',
      ),
    ).toBe(
      '<blockquote>First line\n<b>Second line</b></blockquote>\n\n<blockquote expandable>Hidden first\nHidden second</blockquote>',
    );
  });

  it('normalizes spoiler tags for GramJS MTProto HTML parsing', () => {
    expect(
      telegramHtmlToMtprotoHtml(
        '<b>visible</b> <tg-spoiler>secret</tg-spoiler>',
      ),
    ).toBe('<b>visible</b> <spoiler>secret</spoiler>');
  });

  it('keeps ins and strike formatting through GramJS parsing', () => {
    const html = '<ins>a</ins> <strike>b</strike> <del>c</del>';
    const [text, entities] = HTMLParser.parse(telegramHtmlToMtprotoHtml(html));

    expect(text).toBe('a b c');
    expect(entities.map((entity) => entity.className)).toEqual([
      'MessageEntityUnderline',
      'MessageEntityStrike',
      'MessageEntityStrike',
    ]);
    expect(telegramHtmlToManagedMarkup(html)).toBe('++a++ ~~b~~ ~~c~~');
  });

  it('keeps ins and strike written with whitespace inside the tag', () => {
    const [, entities] = HTMLParser.parse(
      telegramHtmlToMtprotoHtml('<ins >a</ins > <strike\n>b</strike >'),
    );

    expect(entities.map((entity) => entity.className)).toEqual([
      'MessageEntityUnderline',
      'MessageEntityStrike',
    ]);
  });

  it('lets GramJS parse spoilers as MTProto spoiler entities', () => {
    const [text, entities] = HTMLParser.parse(
      telegramHtmlToMtprotoHtml('<tg-spoiler>hidden text</tg-spoiler>'),
    );

    expect(text).toBe('hidden text');
    expect(entities).toHaveLength(1);
    expect(entities[0]).toBeInstanceOf(Api.MessageEntitySpoiler);
  });

  it('uses an equivalent joinchat URL for invite links in GramJS album captions', () => {
    expect(
      telegramHtmlToGramJsAlbumHtml(
        '<a href="https://t.me/+mbliuCdzB4k0ODdk">Бізнес-патерни</a> <a href="https://example.com/a+b">Site</a>',
      ),
    ).toBe(
      '<a href="https://t.me/joinchat/mbliuCdzB4k0ODdk">Бізнес-патерни</a> <a href="https://example.com/a+b">Site</a>',
    );
  });

  it('turns canonical custom emoji markup into a Telegram custom emoji entity', () => {
    const [text, entities] = HTMLParser.parse(
      telegramMarkupToHtml('Hello ![🔥](tg://emoji?id=5368324170671202286)'),
    );

    expect(text).toBe('Hello 🔥');
    expect(entities[0]).toBeInstanceOf(Api.MessageEntityCustomEmoji);
    expect(entities[0]).toMatchObject({
      offset: 6,
      length: 2,
    });
    expect(
      (entities[0] as Api.MessageEntityCustomEmoji).documentId.toString(),
    ).toBe('5368324170671202286');
  });
});

describe('telegramHtmlToManagedMarkup', () => {
  it('restores fenced code blocks with a language label', () => {
    expect(
      telegramHtmlToManagedMarkup(
        '<pre><code class="language-сделка">убрать слабый актив\n→ не держать минус внутри группы</code></pre>',
      ),
    ).toBe(
      '```сделка\nубрать слабый актив\n→ не держать минус внутри группы```',
    );
  });

  it('restores custom emoji entities to canonical managed markup', () => {
    expect(
      telegramHtmlToManagedMarkup(
        '<tg-emoji emoji-id="5368324170671202286">🔥</tg-emoji>',
      ),
    ).toBe('![🔥](tg://emoji?id=5368324170671202286)');
  });
});

describe('parseTelegramSpoilers', () => {
  it.each([
    [
      'hello ||secret|| world',
      'hello secret world',
      [{ type: 'spoiler', offset: 6, length: 6 }],
    ],
    ['||secret||', 'secret', [{ type: 'spoiler', offset: 0, length: 6 }]],
    [
      'a ||one|| b ||two|| c',
      'a one b two c',
      [
        { type: 'spoiler', offset: 2, length: 3 },
        { type: 'spoiler', offset: 8, length: 3 },
      ],
    ],
    [
      'привет ||секрет|| текст',
      'привет секрет текст',
      [{ type: 'spoiler', offset: 7, length: 6 }],
    ],
    [
      'emoji 😀 ||hidden 😀 text|| end',
      'emoji 😀 hidden 😀 text end',
      [{ type: 'spoiler', offset: 9, length: 14 }],
    ],
  ] as const)('parses spoiler entities for %s', (input, text, entities) => {
    expect(parseTelegramSpoilers(input)).toEqual({ text, entities });
  });

  it('leaves an unmatched delimiter as safe plain text', () => {
    expect(parseTelegramSpoilers('broken ||secret')).toEqual({
      text: 'broken ||secret',
      entities: [],
    });
  });

  it('keeps empty delimiters literal and creates no empty entity', () => {
    expect(parseTelegramSpoilers('empty |||| test')).toEqual({
      text: 'empty |||| test',
      entities: [],
    });
  });

  it('produces an explicit GramJS spoiler entity with UTF-16 offsets', () => {
    const html = telegramMarkupToHtml('emoji 😀 ||hidden 😀 text|| end');
    const [text, entities] = HTMLParser.parse(telegramHtmlToMtprotoHtml(html));
    const spoiler = entities.find(
      (entity) => entity instanceof Api.MessageEntitySpoiler,
    );

    expect(text).toBe('emoji 😀 hidden 😀 text end');
    expect(spoiler).toMatchObject({ offset: 9, length: 14 });
  });
});
