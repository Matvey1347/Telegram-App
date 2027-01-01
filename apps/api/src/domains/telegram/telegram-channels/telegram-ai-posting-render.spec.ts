import { appendChannelEndingSignature } from '@telegram-system/shared';
import { telegramMarkupToHtml } from '@api/telegram/shared/markup/telegram-markup';
import {
  formatTelegramAiPostingArticle,
  renderTelegramAiPostingText,
  validateTelegramAiPostingCaption,
} from './telegram-ai-posting-render';

describe('Telegram AI posting renderer', () => {
  describe('occasional source footer', () => {
    const post = (url: string) => `Факт із програми.\n\n🔗 [єОселя](${url})`;
    // /a..: the URL decides, so a re-render gives the same result
    const rendered = Array.from({ length: 30 }, (_, index) =>
      renderTelegramAiPostingText(post(`https://example.com/p${index}`), { singleSourceFooter: true }));

    it('keeps the footer for about one source in three', () => {
      const kept = rendered.filter((text) => text.includes('[Джерело]('));
      expect(kept).toHaveLength(10);
      expect(rendered.filter((text) => text === 'Факт із програми.')).toHaveLength(20);
      expect(kept.map((text) => renderTelegramAiPostingText(text, { singleSourceFooter: true }))).toEqual(kept);
    });

    it('drops a headed list of sources', () => {
      const headed = 'Факт.\n\nДжерела:\n[А](https://example.com/a)\n[Б](https://example.com/b)';
      expect(renderTelegramAiPostingText(headed, { singleSourceFooter: true })).toBe('Факт.');
    });

    it('never lists several sources and keeps in-text links, photo credit and the default behaviour', () => {
      const list = 'За [умовами](https://example.com/a) діє пільга.\n\n🔗 [А](https://example.com/a)\n🔗 [Б](https://example.com/b)';
      expect(renderTelegramAiPostingText(list, { singleSourceFooter: true }))
        .toBe('За [умовами](https://example.com/a) діє пільга.');
      const credit = 'Факт.\n\n📷 [Автор](https://example.com/photo)';
      expect(renderTelegramAiPostingText(credit, { singleSourceFooter: true })).toBe(credit);
      expect(renderTelegramAiPostingText(list, {})).toBe(list);
    });
  });

  it('converts model markdown into deterministic editor formatting', () => {
    const result = renderTelegramAiPostingText('**Жирный** и _курсив_', {});
    expect(result).toBe('**Жирный** и __курсив__');
    expect(result).not.toMatch(/<\/?[a-z][^>]*>/i);
  });

  it.each(['mailto:news@example.com', 'javascript:void(0)'])(
    'keeps unsupported destinations as non-clickable text in the default format: %s',
    (destination) => {
      const input = `Read [source](${destination}).`;
      expect(telegramMarkupToHtml(renderTelegramAiPostingText(input, {}))).toBe(input);
    },
  );

  it('preserves nested URL parentheses and rejects credential-bearing links', () => {
    const input = '[source](https://example.com/Research_(Part_(2026))) and [private](https://user@example.com/Research_(Part_(2026)))';
    const result = renderTelegramAiPostingText(input, { articleFormat: true });
    expect(telegramMarkupToHtml(result))
      .toBe('<a href="https://example.com/Research_%28Part_%282026%29%29">source</a> and private');
  });

  it.each([
    '[source](mailto:news@example.com)',
    '[source](javascript:void(0))',
    '[source](tg://user?id=invalid)',
    '[source](https://example.com/Research_(2026)',
    '[source](https://example.com/Research_2026',
  ])('renders only the label for a generated source with an invalid destination: %s', (source) => {
    const result = renderTelegramAiPostingText(`Read ${source} for details.`, { articleFormat: true });
    expect(telegramMarkupToHtml(result)).toBe('Read source for details.');
  });

  it('preserves Telegram mentions in generated text', () => {
    const result = renderTelegramAiPostingText('Ask [Ada](tg://user?id=42).', { articleFormat: true });
    expect(telegramMarkupToHtml(result)).toBe('Ask <a href="tg://user?id=42">Ada</a>.');
  });

  it('preserves a nested source link inside bold text', () => {
    const result = renderTelegramAiPostingText('Read **[source](https://example.com/Research_(2026))**.', { articleFormat: true });
    expect(telegramMarkupToHtml(result))
      .toBe('Read <b><a href="https://example.com/Research_%282026%29">source</a></b>.');
  });

  it.each([
    ['**A** — License; **B** — Subscribe.', '<b>А</b> — License\n<b>Б</b> — Subscribe.'],
    ['**A — License**; **B — Subscribe.**', '<b>А — License</b>\n<b>Б — Subscribe.</b>'],
    ['**A — License; B — Subscribe.**', '<b>А — License</b>\n<b>Б — Subscribe.</b>'],
    ['A — [A](https://example.com/options;2026); B — [B](tg://user?id=42).', 'А — <a href="https://example.com/options;2026">A</a>\nБ — <a href="tg://user?id=42">B</a>.'],
    ['A — [Ліцензія](https://example.com/Research_(2026); B — Підписка.', 'А — Ліцензія\nБ — Підписка.'],
  ])('preserves authored bold spans in adjacent A/B options: %s', (options, expected) => {
    const article = formatTelegramAiPostingArticle('Choose a plan', `Choices?\n\n${options}`);
    expect(telegramMarkupToHtml(renderTelegramAiPostingText(article, { articleFormat: true })))
      .toBe(`<b>Choose a plan</b>\n\nChoices?\n${expected}`);
  });

  it('preserves a linked first line that matches the article title', () => {
    const article = formatTelegramAiPostingArticle('Вибір', '[Вибір](https://example.com/Research_(2026)).\n\nДеталі.');
    expect(telegramMarkupToHtml(renderTelegramAiPostingText(article, { articleFormat: true })))
      .toBe('<b>Вибір</b>\n\n<a href="https://example.com/Research_%282026%29">Вибір</a>.\n\nДеталі.');
  });

  it('removes a duplicate title when its link destination is rejected', () => {
    const article = formatTelegramAiPostingArticle('Вибір', '[Вибір](mailto:news@example.com).\n\nДеталі.');
    expect(telegramMarkupToHtml(renderTelegramAiPostingText(article, { articleFormat: true })))
      .toBe('<b>Вибір</b>\n\nДеталі.');
  });

  it('keeps a multiword hashtag intact in the ending', () => {
    expect(renderTelegramAiPostingText('Текст #психологія_та_стан', {
      ending: 'Канал',
      hashtags: 'ending_inline',
    })).toBe('Текст\n\nКанал | #психологія_та_стан');
  });

  it('adds a configured ending exactly once when the model omitted or included it', () => {
    const ending = '[Подписаться](https://t.me/example)';
    for (const text of ['Полезный текст', `Полезный текст\n\n${ending}`]) {
      const result = renderTelegramAiPostingText(text, { ending });
      expect(result.match(/Подписаться/g)).toHaveLength(1);
      expect(
        validateTelegramAiPostingCaption(result, ending).errors,
      ).not.toContain('ending');
    }
    expect(
      renderTelegramAiPostingText('**Текст**\n\nПодписаться', {
        ending: 'Подписаться',
      }),
    ).toBe('**Текст**\n\nПодписаться');
  });

  it('converts quote lines with the existing editor quote syntax', () => {
    expect(
      renderTelegramAiPostingText('> Первая строка\n> Вторая строка', {}),
    ).toBe('> Первая строка\n> Вторая строка');
  });

  it('cleans unsupported HTML and markdown and validates empty and overlong captions', () => {
    const result = renderTelegramAiPostingText(
      '<script>alert(1)</script> ## Заголовок\n\n- **Текст** ~~зачёркнут~~',
      {},
    );
    expect(result).toBe('alert(1) Заголовок\n\n**Текст** зачёркнут');
    expect(validateTelegramAiPostingCaption('', '').errors).toContain('empty');
    expect(
      validateTelegramAiPostingCaption('a'.repeat(4), '', 3).errors,
    ).toContain('length');
  });

  it('places extracted hashtags according to configuration', () => {
    expect(
      renderTelegramAiPostingText('Текст #правило', { hashtags: 'end' }),
    ).toBe('Текст\n\n#правило');
  });

  it('places only one hashtag next to the intact configured ending', () => {
    const ending = '**Жіноча сила** ![🍃](tg://emoji?id=42)';
    expect(renderTelegramAiPostingText('Текст #память #мозок', {
      ending, hashtags: 'ending_inline',
    })).toBe(`Текст\n\n${ending} | #память`);
    expect(renderTelegramAiPostingText('Текст #память #мозок', {
      hashtags: 'ending_inline',
    })).toBe('Текст\n\n#память');
    expect(renderTelegramAiPostingText('Текст', {
      ending, hashtags: 'ending_inline',
    })).toBe(`Текст\n\n${ending}`);
  });

  it('keeps numeric hash tokens in the sentence and extracts only letter hashtags', () => {
    expect(
      renderTelegramAiPostingText(
        'Версия #1 вышла в #2024 году, #релиз_2 готов.',
        {
          hashtags: 'end',
        },
      ),
    ).toBe('Версия #1 вышла в #2024 году, готов.\n\n#релиз_2');
  });

  it('preserves configured editor markup byte-for-byte', () => {
    const ending =
      '__курсив__ ++подчёркивание++ ![x](tg://emoji?id=42) [ссылка](https://t.me/example)';
    expect(renderTelegramAiPostingText('Текст', { ending })).toBe(
      `Текст\n\n${ending}`,
    );
  });

  it('keeps two spaces between the default custom emoji and channel link in Telegram HTML', () => {
    const ending = appendChannelEndingSignature('', {
      title: 'Жіноча сила',
      username: 'women_power',
      presentationIconPresentation: {
        type: 'unicode',
        value: '🍃',
        telegramCustomEmojiId: '42',
      },
    });
    const caption = renderTelegramAiPostingText('Текст', { ending });
    expect(telegramMarkupToHtml(caption)).toContain(
      '<tg-emoji emoji-id="42">🍃</tg-emoji>  <a href="https://t.me/women_power">Жіноча сила</a>',
    );
  });

  it('detects a model ending duplicate by visible text', () => {
    const ending = '__курсив__ ++подчёркивание++';
    expect(
      renderTelegramAiPostingText('Текст\n\n_курсив_ подчёркивание', {
        ending,
      }),
    ).toBe(`Текст\n\n${ending}`);
  });

  it.each(['AI', 'Крипта'])('keeps one short custom emoji ending when rendering %s', (title) => {
    const ending = `![📣](tg://emoji?id=5771763471125323514)  [${title}](https://t.me/channel)`;
    const text = `A sentence about ${title}.\n\n${ending}`;
    expect(renderTelegramAiPostingText(text, { articleFormat: true, ending })).toBe(`A sentence about ${title}.\n\n${ending}`);
    expect(renderTelegramAiPostingText(text, { articleFormat: true, ending, omitEnding: true, hashtags: 'disabled' })).toBe(`A sentence about ${title}.`);
  });

  it('does not extract a hash from a link URL fragment', () => {
    expect(
      renderTelegramAiPostingText(
        'Откройте [раздел](https://example.com/page#topic) #новости',
        { hashtags: 'end' },
      ),
    ).toBe('Откройте [раздел](https://example.com/page#topic)\n\n#новости');
  });
});
