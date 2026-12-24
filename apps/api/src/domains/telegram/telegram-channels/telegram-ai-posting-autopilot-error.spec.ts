import { classifyAutopilotError } from './telegram-ai-posting-autopilot-error';

describe('classifyAutopilotError', () => {
  it.each(['AI_POSTING_TELEGRAM_LENGTH', 'AI_POSTING_TELEGRAM_LENGTH_WITH_IMAGE'])(
    'classifies %s as a text length failure, not a publication or image one',
    (code) => {
      expect(classifyAutopilotError(new Error(code))).toBe('TEXT_TOO_LONG');
    },
  );
});
