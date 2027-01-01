import { generateTelegramAiPostingDraft } from './telegram-ai-posting-draft-generator';
import { telegramAiPostingVisibleText } from './telegram-ai-posting-render';

describe('AI Posting caption capacity', () => {
  it.each([{ captionLimit: 1024, minimum: 1200 }, { captionLimit: 1024, minimum: 1000 }, { captionLimit: 4096, minimum: 1200 }])('fits an illustrated draft and signature to capacity $captionLimit and minimum $minimum', async ({ captionLimit, minimum }) => {
    const longText = 'A practical detail helps readers make a better decision. '.repeat(23);
    const shortText = 'A practical detail helps readers make a better decision. '.repeat(15);
    const invoke = jest.fn(async (stage: string, _category: string, prompt: string) => {
      if (stage === 'review') return JSON.stringify({ approved: true, reasons: [] });
      if (prompt.includes('Shorten')) return JSON.stringify({ text: shortText });
      return JSON.stringify({ title: 'A practical idea', text: longText });
    });
    const result = await generateTelegramAiPostingDraft({
      userId: 'user', workspaceId: 'workspace', channelId: 'channel', topic: 'Practical decision',
      config: { boldHeading: true, ending: 'Channel signature', editorialSelection: {
        lengths: [{ id: 'long', name: 'Long', minCharacters: minimum, maxCharacters: 1500 }],
      } },
      captionLengthMax: captionLimit,
      mediaRunState: { referenceImageCache: new Map() },
      execute: jest.fn(), channelAvatar: Promise.resolve(null),
      context: { editorialProfile: { language: 'English' }, history: [], existingPosts: [], sourceContexts: [], imageCandidates: [] },
      planningCost: null, planningOperations: [], operations: [], invoke,
      mode: 'MANUAL', testRunId: 'run', publicationIndex: 0,
      aiDailyBudget: null, aiMonthlyBudget: null,
    } as never, {
      images: { resolve: jest.fn().mockResolvedValue({ image: { url: 'https://example.com/image.jpg' }, readiness: 'READY' }) } as never,
      costs: jest.fn().mockReturnValue({}),
    });
    const length = telegramAiPostingVisibleText(result.text).length;
    expect(length).toBeLessThanOrEqual(captionLimit);
    if (captionLimit === 4096) expect(length).toBeGreaterThan(1024);
    else {
      const initialPrompt = invoke.mock.calls.find(([stage]) => stage === 'text')?.[2] ?? '';
      if (minimum === 1200) expect(initialPrompt).not.toContain('1200–1500');
      const prompt = invoke.mock.calls.find(([, , text]) => text.includes('Shorten'))?.[2] ?? '';
      const allowed = Number(prompt.match(/no more than (\d+)/)?.[1]);
      expect(allowed).toBeLessThanOrEqual(1024 - 'Channel signature'.length - 'A practical idea'.length - 4);
    }
  });
});
