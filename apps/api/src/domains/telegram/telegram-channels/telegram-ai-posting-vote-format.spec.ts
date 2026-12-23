import { formatTelegramAiPostingVote } from './telegram-ai-posting-vote-format';

describe('AI Posting reaction vote', () => {
  it('keeps options together and uses the common reactions', () => {
    expect(
      formatTelegramAiPostingVote('Проголосуйте реакцією.\n\n👍 — страх оцінки\n\n💬 — хаос\n\nПідпис'),
    ).toBe('Проголосуйте реакцією.\n\n👍 — страх оцінки\n❤️ — хаос\n\nПідпис');
  });

  it('replaces rare and repeated reactions', () => {
    expect(formatTelegramAiPostingVote('⏱️ — зараз\n🌿 — пауза\nОберіть реакцію')).toBe(
      '❤️ — зараз\n👍 — пауза\nОберіть реакцію',
    );
    expect(formatTelegramAiPostingVote('Було?\n\n😂 — жиза\n❤️ — ні')).toBe('Було?\n\n👍 — жиза\n❤️ — ні');
  });

  it('replaces premium emoji options', () => {
    expect(
      formatTelegramAiPostingVote('Голосуйте!\n![🌿](tg://emoji?id=42) — пауза\n\n💬 — розмова'),
    ).toBe('Голосуйте!\n❤️ — пауза\n👍 — розмова');
  });

  it('normalizes a bold premium option', () => {
    expect(
      formatTelegramAiPostingVote('Голосуйте!\n**![🌿](tg://emoji?id=42) — пауза**\n\n💬 — розмова'),
    ).toBe('Голосуйте!\n**❤️ — пауза**\n👍 — розмова');
  });

  it.each([
    'Що означають позначки в меню?\n🔥 — гостре\n\n🌿 — веганське',
    'Меню\n🔥 — гостре\n\n🌿 — веганське',
    'Основи React\n📦 — модуль\n\n🧩 — компонент',
    'Чому так?\n\nПояснення реакції тіла.\n\nСхема\n🧠 — мозок\n\n🫀 — серце\n\nПідсумок.',
  ])('keeps a list without an adjacent question: %s', (text) => {
    expect(formatTelegramAiPostingVote(text)).toBe(text);
  });

  it('leaves ordinary emoji lists and single lines alone', () => {
    const list = '🧾 — чек\n\n📦 — доставка';
    expect(formatTelegramAiPostingVote(list)).toBe(list);
    expect(formatTelegramAiPostingVote('🔥 — гаряча тема')).toBe('🔥 — гаряча тема');
  });
});
