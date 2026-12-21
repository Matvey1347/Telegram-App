import { appendChannelEndingSignature } from '@telegram-system/shared';
import { telegramMarkupToHtml } from '@api/telegram/shared/markup/telegram-markup';
import {
  renderTelegramAiPostingText,
  telegramAiPostingAuthoredCharacters,
  validateTelegramAiPostingCaption,
} from './telegram-ai-posting-render';

describe('Telegram AI posting renderer', () => {
  it('preserves a signature word inside the authored paragraph', () => {
    const body = `${'а'.repeat(95)} Сила`;
    expect(renderTelegramAiPostingText(body, { ending: 'Сила', endingBlocksOnly: true }))
      .toBe(`${body}\n\nСила`);
  });

  it('validates just the dedicated signature block, including with inline tags', () => {
    const body = `${'а'.repeat(95)} Сила`;
    const caption = `${body}\n\nСила | #підтримка`;
    expect(validateTelegramAiPostingCaption(caption, 'Сила', 1024, true).valid).toBe(true);
    expect(validateTelegramAiPostingCaption(body, 'Сила', 1024, true).errors).toContain('ending');
    expect(validateTelegramAiPostingCaption(`${caption}\n\nСила`, 'Сила', 1024, true).errors).toContain('ending');
  });

  it('preserves explicit emoji and counts standalone hashtags without provenance', () => {
    const body = `🌿${'а'.repeat(98)}`;
    expect(telegramAiPostingAuthoredCharacters(`💡 ${body}\n\nСила`, 'Сила', 'start')).toBe(99);
    expect(telegramAiPostingAuthoredCharacters(`💡 #тема\n\n${body}\n\nСила`, 'Сила', 'start')).toBe(106);
    expect(telegramAiPostingAuthoredCharacters(body, 'Сила')).toBe(99);
  });

  it('counts author hashtags while excluding the automatic signature footer', () => {
    const body = 'Авторський #тег';
    expect(telegramAiPostingAuthoredCharacters(`${body}\n\nСила | #рубрика`, 'Сила')).toBe([...body].length);
  });

  it('counts 95 characters in an older generated caption with tags below the signature', () => {
    const body = 'а'.repeat(88);
    expect(telegramAiPostingAuthoredCharacters(
      `💡 ${body}\n\nКанал\n\n#пост`, 'Канал', 'start',
    )).toBe(95);
    expect(telegramAiPostingAuthoredCharacters(
      `${body} 💡\n\nКанал\n\n#пост`, 'Канал', 'end',
    )).toBe(95);
  });

  it('converts model markdown into deterministic editor formatting', () => {
    const result = renderTelegramAiPostingText('**Жирный** и _курсив_', {});
    expect(result).toBe('**Жирный** и __курсив__');
    expect(result).not.toMatch(/<\/?[a-z][^>]*>/i);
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

  it('does not extract a hash from a link URL fragment', () => {
    expect(
      renderTelegramAiPostingText(
        'Откройте [раздел](https://example.com/page#topic) #новости',
        { hashtags: 'end' },
      ),
    ).toBe('Откройте [раздел](https://example.com/page#topic)\n\n#новости');
  });
});
