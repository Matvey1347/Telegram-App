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

  it('leaves ordinary emoji lists and single lines alone', () => {
    const list = '🧾 — чек\n\n📦 — доставка';
    expect(formatTelegramAiPostingVote(list)).toBe(list);
    expect(formatTelegramAiPostingVote('🔥 — гаряча тема')).toBe('🔥 — гаряча тема');
  });
});
