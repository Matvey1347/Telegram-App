import { financeChatTranslations, FINANCE_CHAT_LOCALES } from './finance-chat-i18n';

describe('Groshly bot plan wording', () => {
  it.each(FINANCE_CHAT_LOCALES)('names Plus in access prompts (%s)', (locale) => {
    const text = financeChatTranslations[locale];
    for (const prompt of [text.aiGate, text.receiptGate, text.unlockPro]) {
      expect(prompt).toMatch(/plus/i);
      expect(prompt).not.toMatch(/\bpro\b/i);
    }
  });
});
