import { withLeadingEmoji } from './telegram-ai-posting-draft-generator';
import { applyTelegramAiPostingTestRunFormatting, preserveTelegramAiPostingReferences } from './telegram-ai-posting-test-run-format';

describe('AI posting edited text formatting', () => {
  it('preserves source links and configured tags when a revision omits them', () => {
    const config = { ending: 'Канал', hashtags: 'ending_inline' };
    const original = 'Новость [Источник](https://example.org/news)\n\nКанал | #бизнес';
    const revised = preserveTelegramAiPostingReferences('Коротко', original, config);
    expect(applyTelegramAiPostingTestRunFormatting(revised, config)).toBe('Коротко\n\n[Источник](https://example.org/news)\n\nКанал | #бизнес');
    expect(preserveTelegramAiPostingReferences('Коротко', original, config, 'Убери ссылку и хэштег')).toBe('Коротко');
  });
  it('keeps the ending and a single inline hashtag when formatting again', () => {
    const config = { ending: '**Канал** ![🍃](tg://emoji?id=42)', hashtags: 'ending_inline' };
    const result = `Текст\n\n${config.ending} | #тема`;
    expect(applyTelegramAiPostingTestRunFormatting(`${result} #другое`, config)).toBe(result);
    expect(applyTelegramAiPostingTestRunFormatting(result, config)).toBe(result);
  });

  it('places a tag on its own when no ending is configured', () => {
    expect(applyTelegramAiPostingTestRunFormatting('Текст #тема #новости', { hashtags: 'ending_inline' })).toBe('Текст\n\n#тема');
  });
});

describe('occasional source footer around rewrites and emoji rules', () => {
  it('restores in-text links and photo credits lost by a rewrite, but not the dropped source line', () => {
    const original = 'За [умовами](https://example.com/a) діє пільга.\n\n🔗 [Джерело](https://example.com/b)\n📷 [Автор](https://example.com/photo)';
    const result = preserveTelegramAiPostingReferences('Коротко.', original, { singleSourceFooter: true });
    expect(result).toContain('https://example.com/a');
    expect(result).toContain('https://example.com/photo');
    expect(result).not.toContain('https://example.com/b');
  });

  it.each(['start', 'end'])('keeps the source mark with emojiPolicy %s', (policy) => {
    const result = withLeadingEmoji('Факт.\n\n🔗 [Джерело](https://example.com/a)', policy, '💡');
    expect(result).toContain('🔗 [Джерело](https://example.com/a)');
    expect(result).toContain('💡');
  });
});
